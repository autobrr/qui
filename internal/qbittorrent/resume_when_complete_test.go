// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"net/http"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
)

func TestResumeWhenCompleteResumesOnceWhenTheTorrentStarts(t *testing.T) {
	t.Parallel()

	const hash = "0000000000000000000000000000000000000002"
	qbtClient := qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid"})
	client := &Client{
		api:               qbtClient,
		instanceID:        1,
		syncManager:       syncowner.New(qbtClient, qbt.DefaultSyncOptions()),
		optimisticUpdates: ttlcache.New[string, *OptimisticTorrentUpdate](ttlcache.SetDefaultTTL(30 * time.Second)),
	}
	client.updateHealthStatus(true)
	sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)

	synctest.Test(t, func(t *testing.T) {
		const timeout = 2 * time.Second
		var resumes atomic.Int32
		serveInProcess(qbtClient, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v2/sync/maindata":
				state := "stoppedUP"
				if resumes.Load() > 0 {
					state = "stalledUP"
				}
				_, _ = w.Write([]byte(`{"rid":1,"full_update":true,"torrents":{"` + hash + `": {"name":"t", "state":"` + state + `", "amount_left": 0}}}`))
			case "/api/v2/torrents/start", "/api/v2/torrents/resume":
				resumes.Add(1)
			case "/api/v2/app/webapiVersion":
				_, _ = w.Write([]byte("2.16.0"))
			default:
				http.NotFound(w, r)
			}
		}))
		require.NoError(t, client.syncManager.Sync(t.Context()))

		sm.ResumeWhenComplete(1, []string{hash}, ResumeWhenCompleteOptions{CheckInterval: 100 * time.Millisecond, Timeout: timeout})
		time.Sleep(timeout)
		synctest.Wait()

		require.Equal(t, int32(1), resumes.Load())
	})
}
