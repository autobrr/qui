// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/base64"
	"path/filepath"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
)

func TestProcessLinkMode_AddOfATorrentAlreadyInQBittorrentExists(t *testing.T) {
	t.Parallel()

	e, s, adds := newLostLinkEnv(t)
	adds.addErr = &qbittorrent.DuplicateTorrentError{Existing: &qbt.Torrent{Hash: hash123, Name: "Movie", Progress: 1, Size: 5}}

	result := realInjection(s).singleAdd.processHardlinkMode(t.Context(), linkCheck(t, 1, hash123), CrossSeedCandidate{InstanceID: 1, InstanceName: "qbt1"},
		[]byte("torrent"), hash123, "TorrentName", &CrossSeedRequest{},
		&qbt.Torrent{Hash: strings.Repeat("b", 40), ContentPath: filepath.Join(e.downloads, "Movie")},
		"exact", e.files, e.matchedFiles, &qbt.TorrentProperties{SavePath: e.downloads}, "", "")

	require.False(t, result.Success, "result: %+v", result)
	assert.False(t, result.FallbackToRegular, "a torrent already in qBittorrent does not fall back to regular mode")
	assert.True(t, result.Used)
	assert.Equal(t, runresult.Exists, result.Result.Status)
	assert.Equal(t, existsInThisInstance, result.Result.Message)
	assert.Equal(t, &MatchedTorrent{Hash: hash123, Name: "Movie", Progress: 1, Size: 5}, result.Result.MatchedTorrent, "the run keeps the torrent that is there as the match")
	assert.Len(t, adds.added, 1)
	assert.NoFileExists(t, filepath.Join(e.linksB, "Movie", "movie.mkv"), "the link tree is rolled back")
}

type duplicateOnAddSync struct {
	*applyFakeSyncManager
	existing *qbt.Torrent
}

func (f *duplicateOnAddSync) AddTorrent(context.Context, int, []byte, map[string]string) (*qbt.TorrentAddResponse, error) {
	return nil, &qbittorrent.DuplicateTorrentError{Existing: f.existing}
}

func TestRegularAddOfATorrentAlreadyInQBittorrentExists(t *testing.T) {
	t.Parallel()

	const (
		name       = "Quiet.Harbor.2026.1080p.WEB-DL.H.264-LUMA"
		sourceHash = "cccccccccccccccccccccccccccccccccccccccc"
		size       = int64(2_000_000)
	)
	fileName := name + ".mkv"
	torrentData := createNamedFileTestTorrent(t, name, fileName, size)
	instance := &models.Instance{ID: 1, Name: "primary", IsActive: true}
	source := qbt.Torrent{Hash: sourceHash, Name: name, Size: size, TotalSize: size, Progress: 1, SavePath: "/downloads"}
	existing := &qbt.Torrent{Hash: strings.Repeat("d", 40), Name: name, Size: size, Progress: 1}
	settings := models.DefaultCrossSeedAutomationSettings()
	settings.SkipPieceBoundarySafetyCheck = true
	service := testService(t, Parts{
		Settings:  fixedSettings{settings: settings},
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{1: instance}},
		Sync: &duplicateOnAddSync{&applyFakeSyncManager{newFakeSyncManager(instance, []qbt.Torrent{source}, map[string]qbt.TorrentFiles{
			sourceHash: {{Name: fileName, Size: size}},
		})}, existing},
	})

	response, err := service.AutobrrApply(t.Context(), &AutobrrApplyRequest{
		TorrentData: base64.StdEncoding.EncodeToString(torrentData),
		InstanceIDs: []int{1},
	})

	require.NoError(t, err)
	require.Len(t, response.Results, 1)
	result := response.Results[0]
	assert.Equal(t, runresult.Exists, result.Status)
	assert.Equal(t, existsInThisInstance, result.Message)
	assert.Equal(t, &MatchedTorrent{Hash: existing.Hash, Name: name, Progress: 1, Size: size}, result.MatchedTorrent)
}
