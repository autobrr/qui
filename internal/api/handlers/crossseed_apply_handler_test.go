// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	internalqb "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/metadata"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type seasonPackHandlerSyncManager struct {
	*internalqb.SyncManager
	addErr   error
	addCalls int
}

func (s *seasonPackHandlerSyncManager) AddTorrent(ctx context.Context, instanceID int, fileContent []byte, options map[string]string) (*qbt.TorrentAddResponse, error) {
	s.addCalls++
	if s.addErr != nil {
		return nil, s.addErr
	}
	return s.SyncManager.AddTorrent(ctx, instanceID, fileContent, options)
}

type applyHandlerRig struct {
	svc      *crossseed.Service
	sync     *seasonPackHandlerSyncManager
	stub     *qbtstub.Server
	instance *models.Instance
}

func newApplyHandlerRig(t *testing.T, params *models.InstanceUpdateParams) *applyHandlerRig {
	t.Helper()
	stub := qbtstub.New(t, t.TempDir())
	db := testdb.NewMigratedSQLite(t, t.Name())
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "primary", stub.URL, "", "", nil, nil, false, params.HasLocalFilesystemAccess)
	require.NoError(t, err)
	instance, err = instances.Update(t.Context(), instance.ID, instance.Name, instance.Host, "", "", nil, nil, params)
	require.NoError(t, err)

	clients, err := internalqb.NewClientPool(instances, models.NewInstanceErrorStore(db), time.Minute)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clients.Close() })
	sync := &seasonPackHandlerSyncManager{SyncManager: internalqb.NewSyncManager(clients, nil)}
	svc := newCrossSeedService(t, crossseed.Parts{
		Instances:   instances,
		Sync:        sync,
		BackendPool: fsops.NewPool(instances, local.NewBackend()),
	})
	testutil.SetUnexportedField(t, svc, "metadataService", (*metadata.Service)(nil))
	return &applyHandlerRig{svc: svc, sync: sync, stub: stub, instance: instance}
}

func createSeasonPackHandlerTorrent(t *testing.T, rootName string, files []string) string {
	t.Helper()

	info := metainfo.Info{
		Name:        rootName,
		PieceLength: 256 * 1024,
	}
	for _, file := range files {
		content := fmt.Appendf(nil, "content for %s", file)
		info.Files = append(info.Files, metainfo.FileInfo{
			Path:   strings.Split(file, "/"),
			Length: int64(len(content)),
		})
	}
	slices.SortFunc(info.Files, func(a, b metainfo.FileInfo) int {
		return strings.Compare(strings.Join(a.Path, "/"), strings.Join(b.Path, "/"))
	})

	infoBytes, err := bencode.Marshal(info)
	require.NoError(t, err)

	mi := metainfo.MetaInfo{
		AnnounceList: [][]string{{"http://tracker.example.com:8080/announce"}},
		InfoBytes:    infoBytes,
	}

	var buf bytes.Buffer
	require.NoError(t, mi.Write(&buf))
	return base64.StdEncoding.EncodeToString(buf.Bytes())
}

func TestSeasonPackApply_Returns500ForFailedApplyResponse(t *testing.T) {
	packName := "Cool.Show.S01.1080p.WEB.x264-GRP"
	packFile := "Cool.Show.S01E01.1080p.WEB.x264-GRP.mkv"
	torrentData := createSeasonPackHandlerTorrent(t, packName, []string{packFile})

	metaBytes, err := base64.StdEncoding.DecodeString(torrentData)
	require.NoError(t, err)
	meta, err := crossseed.ParseTorrentMetadataWithInfo(metaBytes)
	require.NoError(t, err)

	rig := newApplyHandlerRig(t, &models.InstanceUpdateParams{
		HasLocalFilesystemAccess: new(true),
		UseHardlinks:             new(true),
		HardlinkBaseDir:          new(t.TempDir()),
	})
	inst := rig.instance

	episodeName := "Cool.Show.S01E01.1080p.WEB.x264-GRP"
	downloads := t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Join(downloads, episodeName), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(downloads, episodeName, packFile), make([]byte, meta.Files[0].Size), 0o600))
	episode, _ := qbtstub.NewTorrentFile(t, episodeName, qbtstub.TorrentFile{Path: packFile, Size: meta.Files[0].Size})
	rig.stub.Seed(episode, downloads)
	rig.sync.addErr = errors.New("qb add failed")

	svc := rig.svc
	syncManager := rig.sync
	testutil.SetUnexportedField(t, svc, "automationSettingsLoader", func(context.Context) (*models.CrossSeedAutomationSettings, error) {
		return &models.CrossSeedAutomationSettings{
			SeasonPackEnabled:           true,
			SeasonPackCoverageThreshold: 1,
		}, nil
	})

	handler := &CrossSeedHandler{service: svc}

	body, err := json.Marshal(crossseed.SeasonPackApplyRequest{
		TorrentName: packName,
		TorrentData: torrentData,
		InstanceIDs: []int{inst.ID},
	})
	require.NoError(t, err)

	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/cross-seed/season-pack/apply", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	resp := httptest.NewRecorder()

	handler.SeasonPackApply(resp, req)

	require.Equal(t, http.StatusInternalServerError, resp.Code)
	require.Contains(t, resp.Body.String(), "Failed to apply season pack")
	require.Equal(t, 1, syncManager.addCalls, "the 500 must come from the AddTorrent failure, not an earlier assembly error")
}

func TestAutobrrApplyAcceptsOptionalAnnouncementName(t *testing.T) {
	rig := newApplyHandlerRig(t, &models.InstanceUpdateParams{})
	instance, svc := rig.instance, rig.svc
	testutil.SetUnexportedField(t, svc, "automationSettingsLoader", func(context.Context) (*models.CrossSeedAutomationSettings, error) {
		return &models.CrossSeedAutomationSettings{}, nil
	})

	body, err := json.Marshal(map[string]any{
		"torrentData": createSeasonPackHandlerTorrent(t, "Downloaded.Name.2025.1080p.WEB-DL.H.265-LUMA", []string{"movie.mkv"}),
		"torrentName": "Announced.Name.2025.1080p.WEB-DL.H.264-LUMA",
		"instanceIds": []int{instance.ID},
	})
	require.NoError(t, err)

	handler := &CrossSeedHandler{service: svc}
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/cross-seed/apply", bytes.NewReader(body))
	resp := httptest.NewRecorder()
	handler.AutobrrApply(resp, req)

	require.Equal(t, http.StatusOK, resp.Code)
}

func TestManualMatchApplyFailsWhenSettingsReadFails(t *testing.T) {
	rig := newApplyHandlerRig(t, &models.InstanceUpdateParams{})
	instance, svc, syncManager := rig.instance, rig.svc, rig.sync
	testutil.SetUnexportedField(t, svc, "automationSettingsLoader", func(context.Context) (*models.CrossSeedAutomationSettings, error) {
		return nil, errors.New("settings unavailable")
	})

	body, err := json.Marshal(ManualMatchApplyRequest{
		InstanceID:  instance.ID,
		TorrentData: createSeasonPackHandlerTorrent(t, "Harbor.Signal.2026.1080p.WEB-DL.H.264-LUMA", []string{"movie.mkv"}),
		TargetHash:  "target",
	})
	require.NoError(t, err)

	handler := &CrossSeedHandler{service: svc}
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/cross-seed/manual/apply", bytes.NewReader(body))
	resp := httptest.NewRecorder()
	handler.ManualMatchApply(resp, req)

	require.Equal(t, http.StatusInternalServerError, resp.Code)
	require.Contains(t, resp.Body.String(), "Failed to load cross-seed settings")
	require.Zero(t, syncManager.addCalls)
}
