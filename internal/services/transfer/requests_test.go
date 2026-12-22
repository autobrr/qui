// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func (r *rig) countFromHere() requests {
	r.t.Helper()
	r.sync.StopSyncsAfterWrites()
	return r.readsOfQBittorrent()
}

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
	before := r.countFromHere()

	record := r.run(r.request(pack))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	got := r.since(before)
	for _, side := range []struct {
		name   string
		got    map[string]int
		reads  int
		others map[string]int
	}{
		{"source", got.source, 9, map[string]int{"torrents/export": 2, "torrents/files": 8}},
		{"target", got.target, 4, map[string]int{"app/preferences": 1, "torrents/files": 1}},
	} {
		require.Equal(t, side.reads, side.got["sync/maindata"], "%s: one update request for each fresh read", side.name)
		for endpoint, want := range side.others {
			require.Equal(t, want, side.got[endpoint], "%s %s", side.name, endpoint)
		}
	}
}

func TestThePlanOfATransferReadsNoFileListOnAnotherInstance(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	twin, _ := qbtstub.NewContentTorrent(t, "Show.S01.1080p-OTHER", 16,
		qbtstub.ContentFile{Path: episode1, Data: pack.files[episode1]},
		qbtstub.ContentFile{Path: episode2, Data: pack.files[episode2]},
		qbtstub.ContentFile{Path: episode3, Data: pack.files[episode3]})
	write(t, filepath.Join(r.dstDir, "Show.S01.1080p-OTHER"), pack.files)
	r.dst.Seed(twin, r.dstDir)
	r.readBoth()
	before := r.readsOfQBittorrent()

	_, err := r.svc.Preview(t.Context(), r.request(pack))

	require.NoError(t, err)
	got := r.since(before)
	if trackers := got.target["torrents/info"]; trackers > 0 {
		got.target["total"] -= trackers
		delete(got.target, "torrents/info")
	}
	require.Equal(t, requests{
		source: map[string]int{"total": 4, "sync/maindata": 1, "app/webapiVersion": 1, "torrents/export": 1, "torrents/files": 1},
		target: map[string]int{"total": 3, "sync/maindata": 1, "app/webapiVersion": 1, "app/preferences": 1},
	}, got, "the tracker health of the target reads torrents/info on its own clock, apart from the plan")
}
