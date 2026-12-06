// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package share_test

import (
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/share"
)

func TestAShareThatStartsDuringAChangeOfItsTorrentUsesTheNewTorrent(t *testing.T) {
	user := qbittorrent.Actor{Kind: qbittorrent.ActorUser}
	for name, tc := range map[string]struct {
		change func(r *rig) error
		check  func(t *testing.T, r *rig, sh *share.Share)
	}{
		"a move": {
			change: func(r *rig) error {
				return r.sync.SetLocation(r.t.Context(), r.instance.ID, []string{r.hash}, filepath.Join(r.dir, "moved"), user)
			},
			check: func(t *testing.T, r *rig, sh *share.Share) {
				require.Equal(t, filepath.Join(r.dir, "moved"), sh.SavePath)
				require.Equal(t, filepath.Join(r.dir, "moved"), r.stub.LastParams("torrents/add").Get("savepath"))
			},
		},
		"a file rename": {
			change: func(r *rig) error {
				return r.sync.RenameTorrentFile(r.t.Context(), r.instance.ID, r.hash,
					showName+"/Show.S01E02.mkv", showName+"/Renamed.S01E02.mkv", user)
			},
			check: func(t *testing.T, _ *rig, sh *share.Share) {
				require.Contains(t, sh.Files, showName+"/Renamed.S01E02.mkv")
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			r := newRig(t)
			r.clock.onNextRead(func() { require.NoError(t, tc.change(r)) })

			sh := r.start(share.Request{})

			require.Equal(t, share.StateActive, sh.State)
			tc.check(t, r, sh)
		})
	}
}
