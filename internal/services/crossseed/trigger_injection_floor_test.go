// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"go/ast"
	"go/constant"
	"go/parser"
	"go/token"
	"go/types"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

const (
	floorName      = "Harbor.Signal.2026.1080p.WEB-DL.H.264-LUMA"
	floorIndexerID = 1
	floorPiece     = 16384
	floorPieces    = 4
	floorSize      = floorPieces * floorPiece
)

type floorClient struct {
	db          *database.DB
	instances   *models.InstanceStore
	syncManager *qbittorrent.SyncManager
	store       *models.CrossSeedStore
	stub        *qbtstub.Server
	instanceID  int
	sourceHash  string
	crossSeed   []byte
	wantHash    string
}

type floorRig struct {
	*floorClient
	svc        *Service
	completion *models.InstanceCrossSeedCompletionStore
	downloads  atomic.Int32
}

func floorTorrent(t *testing.T, name, source string, content []byte) []byte {
	t.Helper()
	pieces := make([]byte, floorPieces*metainfo.HashSize)
	data, err := bencode.Marshal(map[string]any{
		"announce": "https://tracker.example.invalid/announce",
		"info": map[string]any{
			"name": name, "source": source, "piece length": int64(floorPiece), "pieces": string(pieces),
			"files": []map[string]any{{"length": int64(len(content)), "path": []string{name + ".mkv"}}},
		},
	})
	require.NoError(t, err)
	return data
}

func newFloorRig(t *testing.T) *floorRig {
	t.Helper()
	return newFloorRigWithDownload(t, floorName, false)
}

func newFloorClient(t *testing.T, downloadName string) *floorClient {
	t.Helper()
	ctx := t.Context()
	savePath := t.TempDir()
	content := bytes.Repeat([]byte{1}, floorSize)
	file := filepath.Join(savePath, floorName, floorName+".mkv")
	require.NoError(t, os.MkdirAll(filepath.Dir(file), 0o755))
	require.NoError(t, os.WriteFile(file, content, 0o600))

	stub := qbtstub.New(t, savePath)
	sourceHash := stub.Seed(floorTorrent(t, floorName, "SRC", content), savePath)
	stub.Edit(sourceHash, func(source *qbtstub.Torrent) { source.CompletionOn = 1 })
	crossSeed := floorTorrent(t, downloadName, "XS", content)
	meta, err := ParseTorrentMetadataWithInfo(crossSeed)
	require.NoError(t, err)

	db := testdb.NewMigratedSQLite(t, "crossseed-trigger-floor")
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(ctx, "lib", stub.URL, "user", "pass", nil, nil, false, new(true))
	require.NoError(t, err)
	clients, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), time.Minute)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clients.Close() })
	_, err = clients.GetClient(ctx, instance.ID)
	require.NoError(t, err)
	syncManager := qbittorrent.NewSyncManager(clients, nil)

	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	settings := models.DefaultCrossSeedAutomationSettings()
	settings.TargetInstanceIDs = []int{instance.ID}
	_, err = store.UpsertSettings(ctx, settings)
	require.NoError(t, err)
	return &floorClient{
		db: db, instances: instances, syncManager: syncManager, store: store,
		stub: stub, instanceID: instance.ID, sourceHash: sourceHash, crossSeed: crossSeed, wantHash: meta.HashV1.String(),
	}
}

func newFloorRigWithDownload(t *testing.T, downloadName string, removeSource bool) *floorRig {
	t.Helper()
	ctx := t.Context()
	rig := &floorRig{floorClient: newFloorClient(t, downloadName)}
	rig.completion = models.NewInstanceCrossSeedCompletionStore(rig.db)
	indexer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/download.torrent":
			rig.downloads.Add(1)
			if removeSource {
				rig.stub.DeleteElsewhereKeepFiles(rig.sourceHash)
				refs, err := rig.syncManager.GetTorrentRefsFresh(ctx, rig.instanceID, qbittorrent.TorrentRefFilter{})
				if err != nil || len(refs) != 0 {
					t.Errorf("refresh after removing the only source returned %d torrents, error %v", len(refs), err)
				}
			}
			w.Header().Set("Content-Type", "application/x-bittorrent")
			_, _ = w.Write(rig.crossSeed)
		case r.URL.Query().Get("t") == "caps":
			w.Header().Set("Content-Type", "application/xml")
			_, _ = fmt.Fprint(w, `<caps><limits default="100" max="100"/><searching><search available="yes" supportedParams="q"/><movie-search available="yes" supportedParams="q"/></searching><categories><category id="2000" name="Movies"/></categories></caps>`)
		default:
			w.Header().Set("Content-Type", "application/rss+xml")
			_, _ = fmt.Fprintf(w, `<rss version="2.0"><channel><title>Floor</title><item><title>%s</title><guid>floor-item</guid><size>%d</size><enclosure url="%s/download.torrent" length="%d" type="application/x-bittorrent" /></item></channel></rss>`,
				floorName, floorSize, "http://"+r.Host, floorSize)
		}
	}))
	t.Cleanup(indexer.Close)
	torznab := newJackettServiceWithIndexers([]*models.TorznabIndexer{{
		ID: floorIndexerID, Name: "Floor Indexer", BaseURL: indexer.URL, Backend: models.TorznabBackendNative, TimeoutSeconds: 5, Enabled: true,
		Capabilities: []string{"search", "movie-search"},
		Categories:   []models.TorznabIndexerCategory{{IndexerID: floorIndexerID, CategoryID: 2000, CategoryName: "Movies"}},
	}})
	t.Cleanup(torznab.Close)

	rig.svc = testService(t, Parts{
		Instances: rig.instances, Sync: rig.syncManager, CrossSeedStore: rig.store, RunHistory: runhistory.New(rig.db, nil), Settings: rig.store, Blocklist: models.NewCrossSeedBlocklistStore(rig.db),
		Torznab: torznab, CompletionStore: rig.completion, Settler: NewSettler(rig.syncManager, nil),
	})
	return rig
}

func (r *floorClient) encoded() string {
	return base64.StdEncoding.EncodeToString(r.crossSeed)
}

func TestInjectionWithoutAService(t *testing.T) {
	for _, tt := range []struct {
		name     string
		download string
		status   runresult.Reason
	}{
		{name: "matching film", download: floorName, status: runresult.Added},
		{name: "different film", download: "Winter.Valley.2026.1080p.WEB-DL.H.264-LUMA", status: runresult.NoMatch},
	} {
		t.Run(tt.name, func(t *testing.T) {
			client := newFloorClient(t, tt.download)
			reader := newSourceReader(client.instances, client.store, false)
			t.Cleanup(reader.releaseCache.Close)
			t.Cleanup(reader.torrentFilesCache.Close)
			t.Cleanup(reader.stringNormalizer.Close)
			syncManager := client.syncManager
			lookup := candidateLookup{sourceReader: &reader, syncManager: syncManager}
			placement := placement{sourceReader: &reader, syncManager: syncManager}
			blocklist := models.NewCrossSeedBlocklistStore(client.db)
			holds := seasonPackCooldowns{candidates: &lookup, placement: &placement, store: client.store, blocklist: blocklist}
			packs := newSeasonPackAddStandIn(func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
				t.Fatal("a film went to season pack assembly")
				return nil, nil
			})
			adder := NewAdder(syncManager, blocklist, NewSettler(syncManager, nil), nil,
				func(context.Context) int64 { return adderBudget }, func(context.Context, int, []string) {})
			pool := newPartialPoolCoordinator(&reader, client.store, syncManager)
			op := newInjection(&lookup, &placement, &holds, syncManager, adder, NewAligner(syncManager), pool, packs)

			require.False(t, client.stub.Has(client.wantHash))
			resp, err := op.inject(t.Context(), &CrossSeedRequest{TorrentData: client.encoded(), TargetInstanceIDs: []int{client.instanceID}})
			require.NoError(t, err)
			require.Equal(t, client.wantHash, resp.TorrentInfo.Hash)
			require.Equal(t, 1, resp.TorrentInfo.TotalFiles)
			require.Equal(t, int64(floorSize), resp.TorrentInfo.Size)
			require.Len(t, resp.Results, 1)
			result := resp.Results[0]
			require.Equal(t, client.instanceID, result.InstanceID)
			require.Equal(t, tt.status, result.Status)
			added := tt.status == runresult.Added
			require.Equal(t, added, resp.Success)
			require.Equal(t, added, result.Success)
			require.True(t, client.stub.Has(client.sourceHash))
			require.Equal(t, added, client.stub.Has(client.wantHash))
			if added {
				require.NotNil(t, result.MatchedTorrent)
				require.Equal(t, client.sourceHash, result.MatchedTorrent.Hash)
				require.Equal(t, 1, client.stub.Writes("torrents/add"))
				require.False(t, client.stub.Stopped(client.wantHash))
			} else {
				require.Zero(t, client.stub.Writes("torrents/add"))
			}
		})
	}
}

type floorRow func(t *testing.T, r *floorRig)

func floorRows() map[trigger]floorRow {
	return map[trigger]floorRow{
		triggerRSS: func(t *testing.T, r *floorRig) {
			run, err := r.svc.RunAutomation(t.Context(), AutomationRunOptions{})
			require.NoError(t, err)
			require.Equal(t, 1, run.CrossSeedsAdded, "%+v", run)
		},
		triggerSeededSearch: func(t *testing.T, r *floorRig) {
			added := make(chan string, 1)
			r.stub.SetOnAdd(func(hash string) { added <- hash })
			_, err := r.svc.StartSearchRun(t.Context(), SearchRunOptions{InstanceID: r.instanceID})
			require.NoError(t, err)
			t.Cleanup(func() {
				r.svc.CancelSearchRun()
				select {
				case <-r.svc.scheduleWake:
				case <-time.After(10 * time.Second):
					t.Error("the Library Scan did not end")
				}
			})
			select {
			case hash := <-added:
				require.Equal(t, r.wantHash, hash)
			case <-time.After(10 * time.Second):
				t.Fatal("the Library Scan added nothing")
			}
		},
		triggerCompletion: func(t *testing.T, r *floorRig) {
			settings := models.DefaultInstanceCrossSeedCompletionSettings(r.instanceID)
			settings.Enabled = true
			_, err := r.completion.Upsert(t.Context(), settings)
			require.NoError(t, err)
			r.svc.HandleTorrentCompletion(t.Context(), r.instanceID, qbt.Torrent{Hash: r.sourceHash, Name: floorName, Progress: 1, CompletionOn: 1})
		},
		triggerInteractiveApply: func(t *testing.T, r *floorRig) {
			source := mustParseHash(t, r.sourceHash)
			search, err := r.svc.SearchTorrentMatches(t.Context(), r.instanceID, source, TorrentSearchOptions{})
			require.NoError(t, err)
			require.Len(t, search.Results, 1)
			match := search.Results[0]
			resp, err := r.svc.ApplyTorrentSearchResults(t.Context(), r.instanceID, source, &ApplyTorrentSearchRequest{Selections: []TorrentSearchSelection{{
				IndexerID: match.IndexerID, Indexer: match.Indexer, DownloadURL: match.DownloadURL, Title: match.Title, GUID: match.GUID,
			}}})
			require.NoError(t, err)
			require.Len(t, resp.Results, 1)
			require.True(t, resp.Results[0].Success, "%+v", resp.Results[0].InstanceResults)
		},
		triggerWebhook: func(t *testing.T, r *floorRig) {
			resp, err := r.svc.AutobrrApply(t.Context(), &AutobrrApplyRequest{TorrentData: r.encoded(), InstanceIDs: []int{r.instanceID}})
			require.NoError(t, err)
			require.True(t, resp.Success, "%+v", resp.Results)
		},
	}
}

func TestEachTriggerAddsThroughTheRealInjection(t *testing.T) {
	rows := floorRows()
	for _, constant := range triggerConstants(t) {
		t.Run(constant.name, func(t *testing.T) {
			row, ok := rows[constant.value]
			require.True(t, ok, "Trigger %s has no row that runs the real Injection", constant.name)
			r := newFloorRig(t)
			require.False(t, r.stub.Has(r.wantHash))
			row(t, r)
			require.True(t, r.stub.Has(r.wantHash), "the qBittorrent stub holds no cross-seed")
		})
	}
}

func TestRSSChecksTheDownloadedTorrentAgainstCurrentSources(t *testing.T) {
	for _, tt := range []struct {
		name         string
		downloadName string
		removeSource bool
		reason       string
		added        int
	}{
		{name: "matching film", downloadName: floorName, reason: "added", added: 1},
		{name: "different film", downloadName: "Winter.Valley.2026.1080p.WEB-DL.H.264-LUMA", reason: "no_match"},
		{name: "source removed during download", downloadName: floorName, removeSource: true, reason: "no_match"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newFloorRigWithDownload(t, tt.downloadName, tt.removeSource)
			require.False(t, r.stub.Has(r.wantHash))
			run, err := r.svc.RunAutomation(t.Context(), AutomationRunOptions{})
			require.NoError(t, err)
			require.Equal(t, int32(1), r.downloads.Load())
			lines := runResultLines(t, r.svc, run.ID)
			require.Len(t, lines, 1)
			require.Equal(t, tt.reason, lines[0].Reason)
			require.Equal(t, tt.added, run.CrossSeedsAdded)
			require.Equal(t, tt.added == 1, r.stub.Has(r.wantHash))
		})
	}
}

type triggerConstant struct {
	name  string
	value trigger
}

func triggerConstants(t *testing.T) []triggerConstant {
	t.Helper()
	fset := token.NewFileSet()
	paths, err := filepath.Glob("*.go")
	require.NoError(t, err)
	var decls []ast.Decl
	for _, path := range paths {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fset, path, nil, 0)
		require.NoError(t, err)
		for _, decl := range file.Decls {
			if gen, ok := decl.(*ast.GenDecl); ok && declaresTrigger(gen) {
				decls = append(decls, gen)
			}
		}
	}
	pkg, err := new(types.Config).Check("triggers", fset, []*ast.File{{Name: ast.NewIdent("triggers"), Decls: decls}}, nil)
	require.NoError(t, err)
	triggerType := pkg.Scope().Lookup("trigger").Type()
	var constants []triggerConstant
	for _, name := range pkg.Scope().Names() {
		c, ok := pkg.Scope().Lookup(name).(*types.Const)
		if !ok || !types.Identical(c.Type(), triggerType) {
			continue
		}
		value, exact := constant.Int64Val(c.Val())
		require.True(t, exact, name)
		constants = append(constants, triggerConstant{name, trigger(value)})
	}
	require.NotEmpty(t, constants)
	return constants
}

func declaresTrigger(gen *ast.GenDecl) bool {
	for _, spec := range gen.Specs {
		switch spec := spec.(type) {
		case *ast.TypeSpec:
			if spec.Name.Name == "trigger" {
				return true
			}
		case *ast.ValueSpec:
			if ident, ok := spec.Type.(*ast.Ident); ok && ident.Name == "trigger" {
				return true
			}
		}
	}
	return false
}
