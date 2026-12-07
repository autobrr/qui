// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"path/filepath"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

var readEndpoints = []string{"app/buildInfo", "app/getFreeSpaceAtPath", "app/preferences", "app/version", "app/webapiVersion",
	"auth/login", "sync/maindata", "torrents/categories", "torrents/export", "torrents/files", "torrents/info", "torrents/properties"}

type requests struct{ source, target map[string]int }

func callsOf(s *qbtstub.Server) map[string]int {
	out := map[string]int{"total": s.Requests()}
	for _, endpoint := range readEndpoints {
		out[endpoint] = s.Calls(endpoint)
	}
	return out
}

func (r *rig) readsOfQBittorrent() requests { return requests{callsOf(r.src), callsOf(r.dst)} }

func (r *rig) since(before requests) requests {
	now := r.readsOfQBittorrent()
	diff := func(a, b map[string]int) map[string]int {
		out := map[string]int{}
		for k, v := range b {
			if d := v - a[k]; d != 0 {
				out[k] = d
			}
		}
		return out
	}
	return requests{diff(before.source, now.source), diff(before.target, now.target)}
}

func newOccupiedRig(t *testing.T) *rig {
	t.Helper()
	r := newRig(t, func(c *transfer.Config) { c.PerSource = 1 })
	other := newShow(t, "Other.Show.S02.720p-GRP")
	write(t, filepath.Join(r.srcDir, "Other.Show.S02.720p-GRP"), other.files)
	r.src.Seed(other.data, r.srcPath())
	copying, held := make(chan struct{}), make(chan struct{})
	t.Cleanup(sync.OnceFunc(func() { close(held) }))
	var once sync.Once
	r.disk.onWrite = func(string) {
		once.Do(func() { close(copying) })
		<-held
	}
	_, err := r.svc.Start(t.Context(), r.request(other))
	require.NoError(t, err)
	<-copying
	return r
}

func TestARuleStartAfterItsPlanAsksQBittorrentNoMoreThanAStart(t *testing.T) {
	for _, crossSeed := range []bool{false, true} {
		started := func(previewFirst bool) requests {
			r := newOccupiedRig(t)
			pack := newPack(t)
			r.seed(pack)
			if crossSeed {
				r.seedEpisodeOf(pack, episode2)
			}
			req := r.request(pack)
			before := r.readsOfQBittorrent()
			var err error
			if previewFirst {
				var preview *transfer.Preview
				preview, err = r.svc.Preview(t.Context(), req)
				require.NoError(t, err)
				_, err = r.svc.StartPreviewed(t.Context(), req, preview)
			} else {
				_, err = r.svc.Start(t.Context(), req)
			}
			require.NoError(t, err)
			return r.since(before)
		}

		require.Equal(t, started(false), started(true), "a rule run asks for each Transfer once, in its plan (cross-seed %v)", crossSeed)
	}
}

func TestAStartAfterAPreviewChecksAgainAfterAWriteOfQui(t *testing.T) {
	for _, side := range []string{"source", "target"} {
		t.Run("a write on the "+side, func(t *testing.T) {
			r := newOccupiedRig(t)
			pack := newPack(t)
			r.seed(pack)
			r.src.AddCategory("tv", r.srcPath())
			r.dst.AddCategory("tv", r.dstDir)
			req := r.request(pack)
			preview, err := r.svc.Preview(t.Context(), req)
			require.NoError(t, err)

			instance := r.source.ID
			if side == "target" {
				instance = r.target.ID
			}
			require.NoError(t, r.sync.EditCategory(t.Context(), instance, "tv", "/elsewhere", qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
			before := r.readsOfQBittorrent()
			_, err = r.svc.StartPreviewed(t.Context(), req, preview)
			require.NoError(t, err)

			require.Positive(t, r.since(before).target["sync/maindata"], "the Start checks the Transfer again")
		})
	}
}
