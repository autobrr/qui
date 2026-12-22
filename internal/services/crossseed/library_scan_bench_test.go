// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func BenchmarkDeduplicateSourceTorrents(b *testing.B) {
	previousLevel := zerolog.GlobalLevel()
	zerolog.SetGlobalLevel(zerolog.WarnLevel)
	b.Cleanup(func() { zerolog.SetGlobalLevel(previousLevel) })

	const (
		shows       = 10
		seasons     = 4
		episodes    = 25
		copiesPerEp = 2
	)
	total := shows * seasons * episodes * copiesPerEp
	torrents := make([]*qbt.Torrent, 0, total)
	files := make(map[string]qbt.TorrentFiles, total)
	seq := 0
	for s := range shows {
		for season := 1; season <= seasons; season++ {
			for ep := 1; ep <= episodes; ep++ {
				name := fmt.Sprintf("Harbor.Watch.%02d.S%02dE%02d.1080p.WEB-DL.DDP5.1.H.264-GRP", s, season, ep)
				for c := range copiesPerEp {
					hash := fmt.Sprintf("%040x", seq+1)
					seq++
					torrents = append(torrents, &qbt.Torrent{
						Hash:     hash,
						Name:     name,
						Progress: 1.0,
						State:    qbt.TorrentStateUploading,
						AddedOn:  int64(1000 + seq),
					})
					if c == 0 {
						files[hash] = qbt.TorrentFiles{{Name: name + "/" + name + ".mkv", Size: 1 << 20}}
					} else {
						files[hash] = qbt.TorrentFiles{{Name: name + ".mkv", Size: 1 << 20}}
					}
				}
			}
		}
	}

	svc := testService(b, Parts{Sync: &fakeSyncManager{files: files}})
	cacheKey := dedupCacheKey(1, torrents)
	deduped, dups := svc.deduplicateSourceTorrents(b.Context(), 1, torrents)
	require.Len(b, deduped, shows*seasons*episodes)
	require.Len(b, dups, shows*seasons*episodes)

	b.ReportAllocs()
	for b.Loop() {
		svc.dedupCache.Delete(cacheKey)
		deduped, _ := svc.deduplicateSourceTorrents(b.Context(), 1, torrents)
		if len(deduped) != shows*seasons*episodes {
			b.Fatalf("got %d deduplicated, want %d", len(deduped), shows*seasons*episodes)
		}
	}
}

func BenchmarkRefreshSearchQueue(b *testing.B) {
	previousLevel := zerolog.GlobalLevel()
	zerolog.SetGlobalLevel(zerolog.WarnLevel)
	b.Cleanup(func() { zerolog.SetGlobalLevel(previousLevel) })

	ctx := b.Context()
	db := testdb.NewMigratedSQLite(b, "crossseed-bench-refresh-queue")
	key := make([]byte, 32)
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(b, err)
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(b, err)
	instance, err := instanceStore.Create(ctx, "Bench", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(b, err)
	indexerStore, err := models.NewTorznabIndexerStore(db, key)
	require.NoError(b, err)
	indexerIDs := make([]int, 0, 3)
	for i := range 3 {
		idx, err := indexerStore.Create(ctx, fmt.Sprintf("Indexer %d", i), fmt.Sprintf("http://indexer/%d", i), "api-key", nil, nil, true, 0, 30)
		require.NoError(b, err)
		indexerIDs = append(indexerIDs, idx.ID)
	}

	const count = 2000
	torrents := make([]qbt.Torrent, 0, count)
	now := time.Now().UTC()
	recent := now.Add(-10 * time.Minute)
	expired := now.Add(-24 * time.Hour)
	for i := range count {
		hash := fmt.Sprintf("%040x", i+1)
		name := fmt.Sprintf("Quiet.Harbor.%04d.2020.1080p.BluRay.x264-GRP", i)
		torrents = append(torrents, qbt.Torrent{
			Hash:     hash,
			Name:     name,
			Progress: 1.0,
			State:    qbt.TorrentStateUploading,
			Size:     1 << 30,
			AddedOn:  now.Add(-48 * time.Hour).Unix(),
		})
		searchedAt := recent
		if i%2 == 0 {
			searchedAt = expired
		}
		require.NoError(b, store.UpsertIndexerSearchHistory(ctx, instance.ID, hash, indexerIDs, searchedAt))
		require.NoError(b, store.UpsertSearchHistory(ctx, instance.ID, hash, searchedAt))
	}

	sync := newFakeSyncManager(instance, torrents, nil)
	svc := testService(b, Parts{
		CrossSeedStore: store,
		Settings:       store,
		Sync:           sync,
	})
	run, err := store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{
		InstanceID: instance.ID,
		StartedAt:  now,
		Status:     models.CrossSeedSearchRunStatusRunning,
	})
	require.NoError(b, err)

	makeState := func() *searchRunState {
		return &searchRunState{
			run: run,
			opts: SearchRunOptions{
				InstanceID:      instance.ID,
				CooldownMinutes: 60,
				Kind:            models.CrossSeedSearchRunKindManual,
			},
			history:                   &collectedResults{},
			resolvedTorznabIndexerIDs: indexerIDs,
		}
	}

	require.NoError(b, svc.refreshSearchQueue(ctx, makeState()))

	b.ReportAllocs()
	for b.Loop() {
		state := makeState()
		if err := svc.refreshSearchQueue(ctx, state); err != nil {
			b.Fatalf("refreshSearchQueue failed: %v", err)
		}
		if state.run.TotalTorrents != count/2 {
			b.Fatalf("got %d eligible, want %d", state.run.TotalTorrents, count/2)
		}
	}
}
