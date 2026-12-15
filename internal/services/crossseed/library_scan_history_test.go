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

func TestRefreshSearchQueue_BulkLoadsSearchHistory(t *testing.T) {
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

	now := time.Now().UTC()
	recent := now.Add(-10 * time.Minute)
	expired := now.Add(-24 * time.Hour)

	const count = 20
	torrents := make([]qbt.Torrent, 0, count+1)
	for i := range count {
		hash := fmt.Sprintf("%040x", i+1)
		name := fmt.Sprintf("Quiet.Harbor.%03d.2021.1080p.BluRay.x264-GRP", i)
		torrents = append(torrents, qbt.Torrent{
			Hash:     hash,
			Name:     name,
			Progress: 1.0,
			State:    qbt.TorrentStateUploading,
			Size:     1 << 30,
			AddedOn:  now.Add(-48 * time.Hour).Unix(),
		})
		if i < 10 {
			require.NoError(t, store.UpsertIndexerSearchHistory(ctx, instance.ID, hash, []int{idx1.ID, idx2.ID}, recent))
			require.NoError(t, store.UpsertSearchHistory(ctx, instance.ID, hash, recent))
		} else {
			require.NoError(t, store.UpsertIndexerSearchHistory(ctx, instance.ID, hash, []int{idx1.ID, idx2.ID}, expired))
			require.NoError(t, store.UpsertSearchHistory(ctx, instance.ID, hash, expired))
		}
	}
	dupHash := fmt.Sprintf("%040x", count+1)
	torrents = append(torrents, qbt.Torrent{
		Hash:     dupHash,
		Name:     torrents[10].Name,
		Progress: 1.0,
		State:    qbt.TorrentStateUploading,
		Size:     1 << 30,
		AddedOn:  now.Add(-24 * time.Hour).Unix(),
	})
	require.NoError(t, store.UpsertIndexerSearchHistory(ctx, instance.ID, dupHash, []int{idx1.ID, idx2.ID}, recent))
	require.NoError(t, store.UpsertSearchHistory(ctx, instance.ID, dupHash, recent))

	svc := testService(t, Parts{
		CrossSeedStore: store,
		Settings:       store,
		Sync:           newFakeSyncManager(instance, torrents, nil),
	})
	run, err := store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{
		InstanceID: instance.ID,
		StartedAt:  now,
		Status:     models.CrossSeedSearchRunStatusRunning,
	})
	require.NoError(t, err)

	state := &searchRunState{
		run: run,
		opts: SearchRunOptions{
			InstanceID:      instance.ID,
			CooldownMinutes: 60,
			Kind:            models.CrossSeedSearchRunKindManual,
		},
		history:                   &collectedResults{},
		resolvedTorznabIndexerIDs: []int{idx1.ID, idx2.ID},
		gazelleClients:            &gazelleClientSet{byHost: map[string]*gazellemusic.Client{"redacted.sh": nil}},
	}

	counted.indexerHistoryQueries.Store(0)
	counted.searchHistoryQueries.Store(0)

	require.NoError(t, svc.refreshSearchQueue(ctx, state))
	require.Equal(t, int64(1), counted.indexerHistoryQueries.Load())
	require.Equal(t, int64(1), counted.searchHistoryQueries.Load())
	require.Equal(t, 9, state.run.TotalTorrents, "items 0..9 are recent and item 10 inherits recent cooldown from its duplicate")
	require.Nil(t, state.historySnapshot, "snapshot must be released after building the queue")
}
