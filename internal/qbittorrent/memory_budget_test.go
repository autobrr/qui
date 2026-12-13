// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"fmt"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/biglib"
)

func TestTrackerFilterDoesNotAllocateASetPerTorrent(t *testing.T) {
	const size = 2000
	domains := make(map[string]map[string]struct{}, size)
	for i := range size {
		hash := fmt.Sprintf("%040x", i+1)
		domains[hash] = map[string]struct{}{"first.example": {}, "second.example": {}}
	}
	sm := &SyncManager{validatedTrackerMapping: map[int]*ValidatedTrackerMapping{
		7: {HashToDomains: domains, DomainToHashes: byDomain(domains)},
	}}
	client := &Client{instanceID: 7}
	filters := FilterOptions{Trackers: []string{"second.example"}, ExcludeTrackers: []string{"third.example"}}
	var rule *torrentListRule
	allocations := testing.AllocsPerRun(10, func() {
		rule = sm.torrentListRuleFor(client, filters, nil, nil, false)
	})

	torrent := &qbt.Torrent{Hash: fmt.Sprintf("%040x", size)}
	sm.updateTrackerMappingForEdit(7, torrent.Hash, "first.example", "third.example")
	require.True(t, rule.match(torrent))
	require.False(t, sm.torrentListRuleFor(client, filters, nil, nil, false).match(torrent))
	require.Less(t, allocations, float64(size)/2)
}

func TestMemoryBudget_ListRead(t *testing.T) {
	const budget = 10 * biglib.MB

	client, err := NewClientWithTimeout(1, biglib.Serve(t, biglib.Torrents(biglib.Size)), "", "", "", nil, nil, false, time.Minute, time.Minute)
	require.NoError(t, err)
	t.Cleanup(client.optimisticUpdates.Close)
	require.NoError(t, client.SyncOwner().Sync(t.Context()))
	sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)
	view := TorrentListView{InstanceID: 1, Sort: "added_on", Order: "desc", Limit: 300}

	allocated := biglib.AllocatedBytes(5, func() {
		response, err := sm.ListTorrents(t.Context(), view)
		require.NoError(t, err)
		require.Len(t, response.Torrents, 300)
	})
	t.Logf("one list read allocates %.1f MB", float64(allocated)/biglib.MB)
	require.LessOrEqual(t, allocated, uint64(budget))
}
