// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"net/http"
	"sync"
	"testing"
	"time"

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

func TestTransferKeepsTheTargetSeedingWhenTheRemovalFromTheSourceFails(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	rejected := false
	r.src.SetOnWrite(func(endpoint string) {
		r.src.Reject = 0
		if endpoint == "torrents/delete" && !rejected {
			rejected = true
			r.src.Reject = http.StatusInternalServerError
		}
	})
	req := r.request(s)
	req.Options.After = transfer.AfterRemoveWithFiles

	failed := r.run(req)

	require.Equal(t, transfer.StateFailed, failed.State)
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	require.True(t, r.seeding(r.target.ID, s.hash), "the target seeds on")
	require.True(t, r.src.Stopped(s.hash), "the source stays stopped until the removal ends")

	r.setClock(clock.Add(time.Hour))
	r.svc.Wake()
	r.svc.Wait()

	done := r.get(failed.ID)
	require.Equal(t, transfer.StateDone, done.State, done.FailureReason)
	require.False(t, r.src.Has(s.hash))
	require.True(t, r.seeding(r.target.ID, s.hash), "the target seeds after the retry")
}
