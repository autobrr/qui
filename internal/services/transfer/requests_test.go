// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
)

func (r *rig) readBoth() {
	r.t.Helper()
	for _, id := range []int{r.source.ID, r.target.ID} {
		_, err := r.sync.GetTorrentRefsFresh(r.t.Context(), id, qbittorrent.TorrentRefFilter{})
		require.NoError(r.t, err)
	}
}

func TestThePlanOfATransferSendsOneUpdateRequestForEachFreshRead(t *testing.T) {
	for _, tc := range []struct {
		name      string
		crossSeed bool
		want      requests
	}{
		{name: "a pack alone", want: requests{
			source: map[string]int{"total": 4, "sync/maindata": 1, "app/webapiVersion": 1, "torrents/export": 1, "torrents/files": 1},
			target: map[string]int{"total": 3, "sync/maindata": 1, "app/webapiVersion": 1, "app/preferences": 1},
		}},
		{name: "one cross-seed that moves", crossSeed: true, want: requests{
			source: map[string]int{"total": 12, "sync/maindata": 2, "app/webapiVersion": 2, "torrents/export": 2, "torrents/files": 6},
			target: map[string]int{"total": 5, "sync/maindata": 2, "app/webapiVersion": 2, "app/preferences": 1},
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			pack := newPack(t)
			r.seed(pack)
			if tc.crossSeed {
				r.seedEpisodeOf(pack, episode2)
			}
			r.readBoth()
			before := r.readsOfQBittorrent()

			_, err := r.svc.Preview(t.Context(), r.request(pack))

			require.NoError(t, err)
			require.Equal(t, tc.want, r.since(before))
		})
	}
}

func TestATransferSendsOneUpdateRequestForEachFreshRead(t *testing.T) {
	r := newRig(t)
	pack := newPack(t)
	r.seed(pack)
	r.readBoth()
	before := r.readsOfQBittorrent()

	record := r.run(r.request(pack))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	got := r.since(before)
	for _, side := range []struct {
		name    string
		got     map[string]int
		reads   int
		others  map[string]int
		written int
	}{
		{"source", got.source, 9, map[string]int{"torrents/export": 2, "torrents/files": 8}, 2},
		{"target", got.target, 4, map[string]int{"app/preferences": 1, "torrents/files": 1}, 3},
	} {
		syncs := side.got["sync/maindata"]
		require.GreaterOrEqual(t, syncs, side.reads, side.name)
		require.LessOrEqual(t, syncs, side.reads+side.written, "%s: one update request for each fresh read, and at most one for each sync after a write that lands while the Transfer runs", side.name)
		for endpoint, want := range side.others {
			require.Equal(t, want, side.got[endpoint], "%s %s", side.name, endpoint)
		}
	}
}
