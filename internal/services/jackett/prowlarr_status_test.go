// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/activity"
)

func TestA429BurstOnOneProwlarrServerReadsTheStatusListOnce(t *testing.T) {
	fake := newFakeProwlarr()
	fake.limited = true
	useFakeHosts(t, fakeHosts{"prowlarr.test": fake})
	synctest.Test(t, func(t *testing.T) {
		gate := make(chan struct{})
		fake.set(func(f *fakeProwlarr) { f.statusGate = gate })
		first := prowlarrTestIndexer(1, "prowlarr.test", 21)
		second := prowlarrTestIndexer(2, "prowlarr.test", 22)
		third := prowlarrTestIndexer(3, "prowlarr.test", 23)
		service := newProwlarrTestService(t, first, second, third)

		searches := []<-chan error{startSearch(t, service, first), startSearch(t, service, second), startSearch(t, service, third)}
		time.Sleep(time.Second)
		synctest.Wait()
		close(gate)
		for _, done := range searches {
			var waitErr *RateLimitError
			require.ErrorAs(t, <-done, &waitErr)
		}

		requests, _, reads := fake.counts()
		assert.Equal(t, 3, requests)
		assert.Equal(t, 1, reads, "each 429 of the burst read the same status list again")
	})
}

func TestA429HoldsTheIndexerWhileQuiReadsTheStatusList(t *testing.T) {
	fake := newFakeProwlarr()
	fake.limited = true
	useFakeHosts(t, fakeHosts{"prowlarr.test": fake})
	synctest.Test(t, func(t *testing.T) {
		started, gate := make(chan struct{}, 1), make(chan struct{})
		fake.set(func(f *fakeProwlarr) { f.statusRead, f.statusGate = started, gate })
		indexer := prowlarrTestIndexer(1, "prowlarr.test", 21)
		service := newProwlarrTestService(t, indexer)

		done := startSearch(t, service, indexer)
		<-started

		var waitErr *RateLimitError
		_, err := service.SyncIndexerCaps(t.Context(), indexer.ID)
		require.ErrorAs(t, err, &waitErr)
		searches, _, _ := fake.counts()
		assert.Equal(t, 1, searches, "a capabilities request reached Prowlarr while qui read the status list after a 429")
		close(gate)
		require.ErrorAs(t, <-done, &waitErr)
		assert.Equal(t, WaitProwlarrQueryLimit, waitErr.Kind)
	})
}

func TestUnreachableProwlarrStopsTheReadsOnceTheWaitEnds(t *testing.T) {
	fake := newFakeProwlarr()
	useFakeHosts(t, fakeHosts{"prowlarr.test": fake})
	synctest.Test(t, func(t *testing.T) {
		indexer := prowlarrTestIndexer(1, "prowlarr.test", 11)
		service := newProwlarrTestService(t, indexer)
		publisher := &recordingPublisher{}
		service.SetActivityPublisher(publisher)
		till := time.Now().Add(10 * time.Minute)
		fake.set(func(f *fakeProwlarr) { f.disabled[11] = till })
		var waitErr *RateLimitError
		require.ErrorAs(t, searchIndexer(t, service, indexer.ID), &waitErr)
		require.Equal(t, WaitProwlarrUnavailable, waitErr.Kind)

		fake.set(func(f *fakeProwlarr) { f.statusFails = true })
		published := publisher.counts()[activity.KindIndexerActivity]
		time.Sleep(time.Until(till) + 2*prowlarrStatusInterval)
		synctest.Wait()
		assert.Greater(t, publisher.counts()[activity.KindIndexerActivity], published, "the activity panel was not told that the wait ended")
		_, _, reads := fake.counts()
		time.Sleep(5 * prowlarrStatusInterval)
		synctest.Wait()
		_, _, readsLater := fake.counts()
		assert.Equal(t, reads, readsLater, "qui kept reading an unreachable Prowlarr after the wait ended")
		assert.Empty(t, activityWaits(t, service))
	})
}

func TestUnavailableInProwlarrRefreshesTheActivityPanelOnlyWhenTheWaitChanges(t *testing.T) {
	fake := newFakeProwlarr()
	useFakeHosts(t, fakeHosts{"prowlarr.test": fake})
	synctest.Test(t, func(t *testing.T) {
		var published atomic.Int32
		slots := newRequestSlots(time.Minute, &mockTorznabIndexerStore{}, func() { published.Add(1) })
		t.Cleanup(slots.stop)
		indexer := prowlarrTestIndexer(1, "prowlarr.test", 11)
		fake.set(func(f *fakeProwlarr) { f.disabled[11] = time.Now().Add(time.Hour) })

		answer429(t, slots, indexer, requestSearch, "60")
		assert.Equal(t, int32(1), published.Load(), "the panel did not learn that the indexer is Unavailable in Prowlarr")

		time.Sleep(prowlarrStatusInterval)
		synctest.Wait()
		assert.Equal(t, int32(1), published.Load(), "a status read with no change refreshed the panel")

		fake.set(func(f *fakeProwlarr) { delete(f.disabled, 11) })
		time.Sleep(prowlarrStatusInterval)
		synctest.Wait()
		assert.Equal(t, int32(2), published.Load(), "the panel did not learn that the indexer is available again")

		fake.set(func(f *fakeProwlarr) { f.disabled[11] = time.Now().Add(time.Hour) })
		answer429(t, slots, indexer, requestSearch, "60")
		slots.forgetUnavailable(indexer.ID)
		assert.Equal(t, int32(4), published.Load(), "the panel did not learn that an edit dropped the wait")
	})
}
