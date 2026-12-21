// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/crossseedroute"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
)

func TestTryMatchAndInject_PreAddCheck(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name         string
		blockHash    func(*ParsedTorrent) string
		blocklistErr bool
		existing     bool
		addDuplicate bool
		link         *dirScanLink
		skipped      bool
		retry        bool
	}{
		{name: "not blocked"},
		{name: "v1 blocked", blockHash: func(p *ParsedTorrent) string { return p.InfoHash }, skipped: true},
		{name: "v2 blocked", blockHash: func(p *ParsedTorrent) string { return p.InfoHashV2 }, skipped: true},
		{name: "blocklist read fails", blocklistErr: true, skipped: true},
		{name: "already in qBittorrent", existing: true},
		{name: "in qBittorrent by the time the add runs", addDuplicate: true},
		{name: "hash on the target's Cross-seed instance", existing: true, link: &dirScanLink{}},
		{name: "unavailable Cross-seed instance skips the match", link: &dirScanLink{state: "offline"}, skipped: true, retry: true},
		{name: "hash on a Source instance of the target", existing: true, link: &dirScanLink{fromSource: true}},
		{name: "disabled Source instance is skipped", existing: true, link: &dirScanLink{fromSource: true, state: "disabled"}},
		{name: "offline Source instance skips the match", link: &dirScanLink{fromSource: true, state: "offline"}, skipped: true, retry: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			ctx := t.Context()
			db := testdb.NewMigratedSQLite(t, "dirscan-blocklist")

			instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
			require.NoError(t, err)
			localFS := true
			instance, err := instanceStore.Create(ctx, "Test", "http://127.0.0.1:8080", "user", "pass", nil, nil, false, &localFS)
			require.NoError(t, err)

			indexerStore, err := models.NewTorznabIndexerStore(db, []byte("01234567890123456789012345678901"))
			require.NoError(t, err)
			indexer, err := indexerStore.Create(ctx, "Indexer", "http://indexer.example.invalid", "api-key", nil, nil, true, 0, 30)
			require.NoError(t, err)

			const name = "example-data-archive.bin"
			torrentBytes := buildTorrentBytes(t, &metainfo.Info{
				Name:        name,
				PieceLength: 16384,
				Length:      4,
				Pieces:      []byte(strings.Repeat("p", 20)),
				MetaVersion: 2,
				FileTree: metainfo.FileTree{Dir: map[string]metainfo.FileTree{
					name: {File: metainfo.FileTreeFile{Length: 4, PiecesRoot: strings.Repeat("r", 32)}},
				}},
			})
			parsed, err := ParseTorrentBytes(torrentBytes)
			require.NoError(t, err)
			require.NotEmpty(t, parsed.InfoHashV2)

			result := &jackett.SearchResult{Title: name, IndexerID: indexer.ID, DownloadURL: "http://indexer.example.invalid/dl", GUID: "guid", Size: 4}
			cache := models.NewTorznabTorrentCacheStore(db)
			require.NoError(t, cache.Store(ctx, &models.TorznabTorrentCacheEntry{
				IndexerID: indexer.ID, CacheKey: result.GUID, TorrentData: torrentBytes,
			}))

			blocklist := models.NewCrossSeedBlocklistStore(db)
			if tt.blockHash != nil {
				hash, parseErr := infohash.Parse(tt.blockHash(parsed))
				require.NoError(t, parseErr)
				_, err = blocklist.Upsert(ctx, instance.ID, hash, "", models.BlockedTorrent{})
				require.NoError(t, err)
			}
			if tt.blocklistErr {
				closed := testdb.NewMigratedSQLite(t, "dirscan-blocklist-closed")
				require.NoError(t, closed.Close())
				blocklist = models.NewCrossSeedBlocklistStore(closed)
			}
			var existing *qbt.Torrent
			if tt.existing {
				existing = &qbt.Torrent{Hash: parsed.InfoHash, Name: name}
			}

			sourceDir := t.TempDir()
			sourceFile := filepath.Join(sourceDir, name)
			require.NoError(t, os.WriteFile(sourceFile, []byte("data"), 0o600))
			searchee := &Searchee{Name: name, Path: sourceFile, Files: []*ScannedFile{{Path: sourceFile, RelPath: name, Size: 4}}}

			manager := &failingTorrentAdder{err: errors.New("add stopped by test")}
			if tt.addDuplicate {
				manager.err = &qbittorrent.DuplicateTorrentError{Existing: &qbt.Torrent{Hash: parsed.InfoHash, Name: name}}
			}
			qbit := adderQbit{torrentAdder: manager, existing: existing}
			if tt.link != nil {
				qbit.existingOn = 2
			}
			var routes *crossseedroute.Service
			if tt.link != nil {
				routes = dirScanRoutes(t, db, *tt.link)
			}
			adder := crossseed.NewAdder(qbit, blocklist, nil, routes,
				func(context.Context) int64 { return 0 }, func(context.Context, int, []string) {})
			cacheDB := &cacheTouchDB{DB: db, done: make(chan struct{})}
			svc := &Service{
				store:          models.NewDirScanStore(db),
				adder:          adder,
				jackettService: jackett.NewService(nil, jackett.WithTorrentCache(models.NewTorznabTorrentCacheStore(cacheDB))),
				injector:       NewInjector(nil, crossseed.NewAligner(manager), adder, qbit, nil, testBackendPool(instance)),
			}
			if tt.link != nil && tt.existing {
				exists, checked := svc.searchResultAlreadyExists(ctx, instance.ID, &jackett.SearchResult{InfoHashV1: parsed.InfoHash}, nil)
				require.True(t, checked)
				require.False(t, exists)
			}

			svc.parser = NewParser(nil)
			svc.searcher = NewSearcher(&stubJackettSearcher{response: &jackett.SearchResponse{
				Results: []jackett.SearchResult{*result}, RequestedIndexerIDs: []int{indexer.ID}, CoveredIndexerIDs: []int{indexer.ID},
			}}, svc.parser)

			l := zerolog.New(io.Discard)
			dir := &models.DirScanDirectory{ID: 1, TargetInstanceID: instance.ID}
			settings := &models.DirScanSettings{MatchMode: models.MatchModeStrict}
			report := svc.processSearchee(ctx, dir, localScanTarget(), searchee, settings, NewMatcher(MatchModeStrict, 0), 0, map[int]struct{}{indexer.ID: {}}, nil, &l)
			select {
			case <-cacheDB.done:
			case <-time.After(10 * time.Second):
				t.Fatal("torrent cache touch did not finish")
			}

			found := tt.existing && (tt.link == nil || tt.link.state == "")
			cleared := !tt.skipped && !found
			require.Equal(t, cleared, manager.called, "AddTorrent must run only for a torrent that the Pre-add check clears")

			report.files = []string{sourceFile}
			decisions := decideSearcheeOutcome([]searcheeFile{{path: sourceFile}}, []int{indexer.ID}, false, []workItemReport{report})
			decision, decided := decisions[sourceFile]
			require.Equal(t, !tt.retry, decided, "only an unavailable linked instance keeps the searchee pending")
			switch {
			case found || tt.addDuplicate:
				require.Equal(t, models.DirScanFileStatusInQBittorrent, decision.status)
			case cleared:
				require.Equal(t, models.DirScanFileStatusError, decision.status, "the add fails in this test")
			case tt.skipped && !tt.retry:
				require.Equal(t, models.DirScanFileStatusNoMatch, decision.status)
			}
		})
	}
}

type dirScanLink struct {
	fromSource bool
	state      string
}

func dirScanRoutes(t *testing.T, db *database.DB, link dirScanLink) *crossseedroute.Service {
	t.Helper()
	ctx := t.Context()

	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	host := qbtstub.New(t, t.TempDir()).URL
	if link.state == "offline" {
		down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
		}))
		t.Cleanup(down.Close)
		host = down.URL
	}
	linked, err := instances.Create(ctx, "linked", host, "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	require.Equal(t, 2, linked.ID)
	if link.state == "disabled" {
		_, err = instances.SetActiveState(ctx, linked.ID, false)
		require.NoError(t, err)
	}
	route := &models.CrossSeedRoute{SourceInstanceID: 1, CrossSeedInstanceID: 2}
	if link.fromSource {
		route.SourceInstanceID, route.CrossSeedInstanceID = 2, 1
	}
	store := models.NewCrossSeedRouteStore(db)
	require.NoError(t, store.Upsert(ctx, route))

	clients, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), 60*time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clients.Close() })
	return crossseedroute.NewService(store, instances, clients, qbittorrent.NewSyncManager(clients, nil), nil)
}

type cacheTouchDB struct {
	*database.DB
	done chan struct{}
}

func (db *cacheTouchDB) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	defer func() { db.done <- struct{}{} }()
	return db.DB.ExecContext(ctx, query, args...)
}
