// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/url"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/infohash"
)

func (r *scheduledRig) blocked() []*models.CrossSeedBlocklistEntry {
	r.t.Helper()
	entries, err := models.NewCrossSeedBlocklistStore(r.db).List(r.t.Context(), r.instanceID)
	require.NoError(r.t, err)
	return entries
}

func (r *scheduledRig) setTorrents(torrents map[string]map[string]any) {
	r.t.Helper()
	encoded, err := json.Marshal(torrents)
	require.NoError(r.t, err)
	r.stub.mu.Lock()
	r.stub.torrents = string(encoded)
	r.stub.mu.Unlock()
}

type flakyBlocklist struct {
	*models.CrossSeedBlocklistStore
	mu    sync.Mutex
	fails int
}

func (b *flakyBlocklist) Upsert(ctx context.Context, instanceID int, hash infohash.Hash, note string, torrent models.BlockedTorrent) (*models.CrossSeedBlocklistEntry, error) {
	b.mu.Lock()
	fail := b.fails > 0
	if fail {
		b.fails--
	}
	b.mu.Unlock()
	if fail {
		return nil, errors.New("database is locked")
	}
	return b.CrossSeedBlocklistStore.Upsert(ctx, instanceID, hash, note, torrent)
}

func TestScheduledDeleteWritesTheOwedBlockWhenTheDeleteFailsAfterQBittorrentRemovedTheTorrent(t *testing.T) {
	paths := map[string]func(rig *scheduledRig){
		"the sync reports the removal": func(rig *scheduledRig) {
			rig.stub.mu.Lock()
			rig.stub.maindata = `{"rid":2,"full_update":false,"torrents_removed":["` + scheduledHashA + `"]}`
			rig.stub.mu.Unlock()
			rig.sync()
		},
		"the next run after a restart": func(rig *scheduledRig) {
			rig.setTorrents(map[string]map[string]any{scheduledHashB: scheduledTorrent(nil)})
			rig.sync()
			rig.restart()
			rig.run()
		},
	}
	for name, settle := range paths {
		for _, block := range []bool{true, false} {
			t.Run(fmt.Sprintf("%s, block %t", name, block), func(t *testing.T) {
				rig := newScheduledRig(t, map[string]map[string]any{
					scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
					scheduledHashB: scheduledTorrent(nil),
				})
				rig.sync()
				rig.schedule(scheduleTerms(t, new(int64(60)), nil, false, block), scheduledHashA)
				rig.stub.mu.Lock()
				rig.stub.refuse = func(path string, _ url.Values) bool {
					return path == "torrents/delete"
				}
				rig.stub.mu.Unlock()

				rig.run()
				require.Empty(t, rig.blocked(), "a failed delete call writes no block")

				settle(rig)

				if !block {
					require.Empty(t, rig.blocked(), "a schedule with no block writes nothing to the Blocklist")
					return
				}
				entries := rig.blocked()
				require.Len(t, entries, 1)
				require.Equal(t, scheduledHashA, entries[0].InfoHash)
				require.Equal(t, "Example.Movie.2024.1080p.WEB-DL-GRP", entries[0].Name)
				require.False(t, rig.scheduled(scheduledHashA), "the owed block drops the row")
			})
		}
	}
}

func TestScheduledDeleteRetriesTheBlocklistWriteThatFailed(t *testing.T) {
	lists := map[string]map[string]map[string]any{
		"other torrents remain": {scheduledHashB: scheduledTorrent(nil)},
		"the last torrent went": {},
	}
	for name, left := range lists {
		t.Run(name, func(t *testing.T) {
			rig := newScheduledRig(t, map[string]map[string]any{
				scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
			})
			rig.schedule(scheduleTerms(t, new(int64(60)), nil, false, true), scheduledHashA)
			rig.blocklist.fails = 1

			rig.run()

			require.Contains(t, rig.deletes(), scheduledHashA)
			require.Empty(t, rig.blocked())
			require.True(t, rig.scheduled(scheduledHashA), "a failed Blocklist write keeps the row")

			rig.setTorrents(left)
			rig.sync()
			rig.svc.mu.Lock()
			clear(rig.svc.lastRuleRun)
			rig.svc.mu.Unlock()
			rig.run()

			entries := rig.blocked()
			require.Len(t, entries, 1)
			require.Equal(t, scheduledHashA, entries[0].InfoHash)
			require.Equal(t, "Example.Movie.2024.1080p.WEB-DL-GRP", entries[0].Name)
			require.False(t, rig.scheduled(scheduledHashA))
			require.Len(t, rig.deletes(), 1, "the retry sends no second delete")
		})
	}
}

func TestScheduledDeleteKeepsTheOwedRowWhileQBittorrentStillHasTheTorrent(t *testing.T) {
	rig := newScheduledRig(t, map[string]map[string]any{
		scheduledHashA: scheduledTorrent(map[string]any{"seeding_time": 3600}),
	})
	rig.schedule(scheduleTerms(t, new(int64(60)), nil, false, true), scheduledHashA)
	rig.stub.mu.Lock()
	rig.stub.refuse = func(path string, _ url.Values) bool {
		return path == "torrents/delete"
	}
	rig.stub.mu.Unlock()

	rig.run()
	rig.svc.mu.Lock()
	clear(rig.svc.lastRuleRun)
	rig.svc.mu.Unlock()
	rig.run()

	require.Empty(t, rig.blocked(), "a torrent that qBittorrent still has gets no block")
	require.True(t, rig.scheduled(scheduledHashA), "the schedule stays for a later delete")
}
