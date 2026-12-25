// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type queryCountingDB struct {
	dbinterface.Querier
	indexerHistoryQueries atomic.Int64
	searchHistoryQueries  atomic.Int64
}

func (q *queryCountingDB) count(query string) {
	switch {
	case strings.Contains(query, "FROM cross_seed_search_history_indexers"):
		q.indexerHistoryQueries.Add(1)
	case strings.Contains(query, "FROM cross_seed_search_history"):
		q.searchHistoryQueries.Add(1)
	}
}

func (q *queryCountingDB) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	q.count(query)
	return q.Querier.QueryContext(ctx, query, args...)
}

func (q *queryCountingDB) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	q.count(query)
	return q.Querier.QueryRowContext(ctx, query, args...)
}

type libraryScanHistoryRig struct {
	svc      *Service
	store    *models.CrossSeedStore
	counted  *queryCountingDB
	instance *models.Instance
	indexers []int
}

func newLibraryScanHistoryRig(t *testing.T, torrents []qbt.Torrent) *libraryScanHistoryRig {
	t.Helper()
	ctx := t.Context()
	db := testdb.NewMigratedSQLite(t, "crossseed-bulk-refresh-queue")
	counted := &queryCountingDB{Querier: db}

	key := make([]byte, 32)
	store, err := models.NewCrossSeedStore(counted, key)
	require.NoError(t, err)
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instanceStore.Create(ctx, "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	indexerStore, err := models.NewTorznabIndexerStore(db, key)
	require.NoError(t, err)
	idx1, err := indexerStore.Create(ctx, "Idx1", "http://idx/1", "key", nil, nil, true, 0, 30)
	require.NoError(t, err)
	idx2, err := indexerStore.Create(ctx, "Idx2", "http://idx/2", "key", nil, nil, true, 0, 30)
	require.NoError(t, err)

	svc := testService(t, Parts{
		CrossSeedStore: store,
		Settings:       store,
		Sync:           newFakeSyncManager(instance, torrents, nil),
	})
	return &libraryScanHistoryRig{svc: svc, store: store, counted: counted, instance: instance, indexers: []int{idx1.ID, idx2.ID}}
}

func libraryScanHistoryTorrent(hash string, i int, addedOn time.Time) qbt.Torrent {
	return qbt.Torrent{
		Hash:     hash,
		Name:     fmt.Sprintf("Quiet.Harbor.%03d.2021.1080p.BluRay.x264-GRP", i),
		Progress: 1.0,
		State:    qbt.TorrentStateUploading,
		Size:     1 << 30,
		AddedOn:  addedOn.Unix(),
	}
}

func TestRefreshSearchQueue_BulkLoadsSearchHistory(t *testing.T) {
	ctx := t.Context()
	now := time.Now().UTC()
	recent := now.Add(-10 * time.Minute)
	expired := now.Add(-24 * time.Hour)

	const count = 20
	torrents := make([]qbt.Torrent, 0, count+1)
	for i := range count {
		torrents = append(torrents, libraryScanHistoryTorrent(fmt.Sprintf("%040x", i+1), i, now.Add(-48*time.Hour)))
	}
	dupHash := fmt.Sprintf("%040x", count+1)
	dup := libraryScanHistoryTorrent(dupHash, 10, now.Add(-24*time.Hour))
	torrents = append(torrents, dup)

	rig := newLibraryScanHistoryRig(t, torrents)
	for i := range count {
		last := expired
		if i < 10 {
			last = recent
		}
		require.NoError(t, rig.store.UpsertIndexerSearchHistory(ctx, rig.instance.ID, torrents[i].Hash, rig.indexers, last))
		require.NoError(t, rig.store.UpsertSearchHistory(ctx, rig.instance.ID, torrents[i].Hash, last))
	}
	require.NoError(t, rig.store.UpsertIndexerSearchHistory(ctx, rig.instance.ID, dupHash, rig.indexers, recent))
	require.NoError(t, rig.store.UpsertSearchHistory(ctx, rig.instance.ID, dupHash, recent))

	run, err := rig.store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{
		InstanceID: rig.instance.ID,
		StartedAt:  now,
		Status:     models.CrossSeedSearchRunStatusRunning,
	})
	require.NoError(t, err)

	state := &searchRunState{
		run: run,
		opts: SearchRunOptions{
			InstanceID:      rig.instance.ID,
			CooldownMinutes: 60,
			Kind:            models.CrossSeedSearchRunKindManual,
		},
		history:                   &collectedResults{},
		resolvedTorznabIndexerIDs: rig.indexers,
		gazelleClients:            &gazelleClientSet{byHost: map[string]*gazellemusic.Client{"redacted.sh": nil}},
	}

	rig.counted.indexerHistoryQueries.Store(0)
	rig.counted.searchHistoryQueries.Store(0)

	require.NoError(t, rig.svc.refreshSearchQueue(ctx, state))
	require.Equal(t, int64(1), rig.counted.indexerHistoryQueries.Load())
	require.Equal(t, int64(1), rig.counted.searchHistoryQueries.Load())
	require.Equal(t, 9, state.run.TotalTorrents, "items 0..9 are recent and item 10 inherits recent cooldown from its duplicate")
	require.Nil(t, state.source.historySnapshot, "snapshot must be released after building the queue")
}

func TestRefreshSearchQueue_ReadsTheHistoryOnceOnlyForALargeQueue(t *testing.T) {
	now := time.Now().UTC()
	library := func(plain, colon int) []qbt.Torrent {
		torrents := make([]qbt.Torrent, 0, plain+colon)
		for i := range plain {
			torrents = append(torrents, libraryScanHistoryTorrent(fmt.Sprintf("%040x", i+1), i, now.Add(-48*time.Hour)))
		}
		for i := range colon {
			torrents = append(torrents, libraryScanHistoryTorrent(fmt.Sprintf("%040x:%d", plain+i+1, i), plain+i, now.Add(-48*time.Hour)))
		}
		return torrents
	}
	hashesOf := func(torrents []qbt.Torrent) []string {
		hashes := make([]string, 0, len(torrents))
		for _, torrent := range torrents {
			hashes = append(hashes, torrent.Hash)
		}
		return hashes
	}
	tests := []struct {
		name                          string
		torrents                      []qbt.Torrent
		picked                        int
		noIndexers, noGazelle         bool
		indexerQueries, searchQueries int64
	}{
		{name: "an empty library reads no history", torrents: library(0, 0)},
		{name: "ten picked torrents read their own history", torrents: library(12, 0), picked: 10, indexerQueries: 10, searchQueries: 10},
		{name: "eleven picked torrents read the history once", torrents: library(12, 0), picked: 11, indexerQueries: 1, searchQueries: 1},
		{name: "a run without Torznab indexers reads no indexer history", torrents: library(12, 0), noIndexers: true, searchQueries: 1},
		{name: "colon hashes without Gazelle read the search history once", torrents: library(10, 2), noGazelle: true, indexerQueries: 1, searchQueries: 1},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			rig := newLibraryScanHistoryRig(t, tc.torrents)
			run, err := rig.store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{
				InstanceID: rig.instance.ID,
				StartedAt:  now,
				Status:     models.CrossSeedSearchRunStatusRunning,
			})
			require.NoError(t, err)
			state := &searchRunState{
				run: run,
				opts: SearchRunOptions{
					InstanceID:      rig.instance.ID,
					CooldownMinutes: 60,
					Kind:            models.CrossSeedSearchRunKindManual,
				},
				history:                   &collectedResults{},
				resolvedTorznabIndexerIDs: rig.indexers,
				gazelleClients:            &gazelleClientSet{byHost: map[string]*gazellemusic.Client{"redacted.sh": nil}},
			}
			if tc.picked > 0 {
				state.opts.SpecificHashes = hashesOf(tc.torrents[:tc.picked])
			}
			if tc.noIndexers {
				state.resolvedTorznabIndexerIDs = nil
			}
			if tc.noGazelle {
				state.gazelleClients = &gazelleClientSet{}
			}

			require.NoError(t, rig.svc.refreshSearchQueue(ctx, state))
			require.Equal(t, tc.indexerQueries, rig.counted.indexerHistoryQueries.Load(), "indexer history queries")
			require.Equal(t, tc.searchQueries, rig.counted.searchHistoryQueries.Load(), "search history queries")
		})
	}
}
