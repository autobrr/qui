// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
)

func TestTransferStopsTheTargetBeforeItStartsTheSourceAgain(t *testing.T) {
	for _, after := range []transfer.After{transfer.AfterKeepStopped, transfer.AfterRemoveWithFiles} {
		t.Run(string(after), func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			r.dst.CheckOnStart, r.dst.CheckSyncs = true, 1000
			var mu sync.Mutex
			var writes []string
			record := func(side string) func(string) {
				return func(endpoint string) {
					if endpoint == "torrents/stop" || endpoint == "torrents/start" {
						mu.Lock()
						writes = append(writes, side+" "+endpoint)
						mu.Unlock()
					}
				}
			}
			r.src.SetOnWrite(record("seedbox"))
			r.dst.SetOnWrite(record("homelab"))
			req := r.request(s)
			req.Options.After = after

			done := r.run(req)

			require.Equal(t, transfer.StateFailed, done.State)
			require.Equal(t, transfer.FailureTemporary, done.FailureClass, done.FailureReason)
			require.Contains(t, done.FailureReason, "did not start to seed")
			require.True(t, r.dst.Stopped(s.hash), "qui stops the torrent that did not start to seed on the target")
			require.False(t, r.src.Stopped(s.hash), "qui starts the torrent on the source again")
			mu.Lock()
			defer mu.Unlock()
			require.Equal(t, []string{"seedbox torrents/stop", "homelab torrents/start", "homelab torrents/stop", "seedbox torrents/start"}, writes,
				"the target stops before the source starts again")
		})
	}
}
