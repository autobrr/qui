// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"io"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

func TestLibraryScanAvailability_ALateAnswerAfterTheLastAddWasLost(t *testing.T) {
	for _, tt := range []struct {
		name   string
		answer error
		cancel bool
		run    models.CrossSeedSearchRunStatus
		state  models.SearchSourceState
	}{
		{name: "the client is back", run: models.CrossSeedSearchRunStatusSuccess, state: models.SearchSourceCompleted},
		{name: "the client is still down", answer: io.ErrUnexpectedEOF, run: models.CrossSeedSearchRunStatusFailed, state: models.SearchSourceInterrupted},
		{name: "a cancel comes first", cancel: true, run: models.CrossSeedSearchRunStatusCanceled, state: models.SearchSourceInterrupted},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "Other", "Seeds")
			r.route("Movies", "Seeds")
			r.hold("Movies", "Movie1", "Movie2")
			r.turnOff("Other")
			late := make(chan struct{})
			answers := sync.OnceFunc(func() { close(late) })
			t.Cleanup(answers)
			r.site.during("Movie2", func() {
				checks, seeds := r.svc.searchState.clients, neededClient{instance: &models.Instance{ID: r.clients["Seeds"].id}, lists: true}
				check := checks.check
				checks.check = func(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error {
					if client.key() != seeds.key() {
						return check(ctx, client, freshness)
					}
					<-late
					return tt.answer
				}
				noWait, cancel := context.WithCancel(t.Context())
				cancel()
				checks.ask(t.Context(), noWait, []sourceNeeds{{clients: []neededClient{seeds}}}, true, true)
				r.clients["Seeds"].loseAdd.Store(true)
			})
			_, err := r.svc.startScheduledScan(t.Context(), r.settings, r.selection("Movies", "Other"))
			require.NoError(t, err)
			r.svc.searchMu.RLock()
			state := r.svc.searchState
			r.svc.searchMu.RUnlock()
			var waiting models.SearchRunSource
			require.Eventually(t, func() bool {
				live, err := r.svc.GetSearchRunStatus(t.Context())
				if err == nil && len(live.Sources) > 0 {
					waiting = live.Sources[0]
				}
				return waiting.State == models.SearchSourceInterrupted
			}, 10*time.Second, time.Millisecond)

			if tt.cancel {
				r.svc.CancelSearchRun()
			} else {
				answers()
			}
			r.waitRunEnd(t)

			run, err := r.store.GetSearchRun(t.Context(), state.run.ID)
			require.NoError(t, err)
			ended := state.sourceStatuses()[0]
			require.Equal(t, tt.run, run.Status)
			require.Equal(t, tt.state, ended.State)
			for _, status := range []models.SearchRunSource{waiting, ended} {
				require.Equal(t, "Seeds", status.UnavailableInstanceName)
				require.Contains(t, status.UnavailableCause, "could not add torrent: ", "a check that still waits tells less than the add")
			}
			require.Equal(t, []string{"Movie1", "Movie2"}, r.site.searched)
			require.Equal(t, []string{"Movie1"}, r.crossSeeds("Seeds"))
			require.Equal(t, 1, r.clients["Seeds"].Writes("torrents/add"), "qui does not send the lost add again")
			require.Equal(t, [2]int{1, 1}, [2]int{run.CrossSeedsAdded, run.TorrentsFailed})
		})
	}
}

func TestLibraryScanAvailability_AnAnswerDuringTheLastCheckCounts(t *testing.T) {
	for _, tt := range []struct {
		name          string
		answer, extra error
		rules         error
		cancel        bool
		state         models.SearchSourceState
		blockedBy     string
		next          []string
	}{
		{name: "a torrent still waits", state: models.SearchSourceCompleted, blockedBy: "Seeds", next: []string{"Song2", "Movie3", "Tv3"}},
		{name: "the client is still down", answer: io.ErrUnexpectedEOF, state: models.SearchSourceInterrupted, blockedBy: "Seeds"},
		{name: "a linked source is down now", extra: io.ErrUnexpectedEOF, state: models.SearchSourceInterrupted, blockedBy: "Extra"},
		{name: "the Route is still down", rules: io.ErrUnexpectedEOF, state: models.SearchSourceInterrupted, blockedBy: "Movies"},
		{name: "a cancel comes first", cancel: true, state: models.SearchSourceInterrupted, blockedBy: "Seeds"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "Other", "Third", "Seeds", "Extra")
			r.route("Movies", "Seeds")
			r.route("Extra", "Seeds")
			r.hold("Movies", "Movie1", "Movie2", "Movie3")
			r.hold("Other", "Tv1", "Tv2", "Tv3")
			r.hold("Third", "Song1", "Song2")
			r.settings.ScheduleMaxSearches = 5
			late, lastCheck := make(chan struct{}), atomic.Bool{}
			answers := sync.OnceFunc(func() { close(late) })
			t.Cleanup(answers)
			var probe chan clientAnswer
			seeds := neededClient{instance: &models.Instance{ID: r.clients["Seeds"].id}, lists: true}
			r.site.during("Movie2", func() {
				checks := r.svc.searchState.clients
				check := checks.check
				checks.check = func(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error {
					switch {
					case client.route != nil && tt.rules != nil:
						return tt.rules
					case client.key() == seeds.key():
						<-late
						return tt.answer
					case client.instance.Name == "Extra" && lastCheck.Load():
						return tt.extra
					case client.instance.Name == "Third" && lastCheck.Load():
						answers()
						assert.Eventually(t, func() bool { return len(probe) == 1 }, clientCheckWait, time.Millisecond)
						if tt.cancel {
							r.svc.CancelSearchRun()
						}
					}
					return check(ctx, client, freshness)
				}
				noWait, cancel := context.WithCancel(t.Context())
				cancel()
				slow := []neededClient{seeds}
				if tt.rules != nil {
					needs, err := r.svc.placement.needsOf(t.Context(), r.clients["Movies"].id)
					assert.NoError(t, err)
					slow = append(slow, needs.routeRules())
				}
				checks.ask(t.Context(), noWait, []sourceNeeds{{clients: slow}}, true, true)
				r.clients["Seeds"].loseAdd.Store(true)
			})
			r.site.during("Tv2", func() {
				probe = r.svc.searchState.clients.down[seeds.key()].probe
				lastCheck.Store(true)
			})

			end := r.scan("Movies", "Other", "Third")

			movies := end.sources["Movies"]
			require.Equal(t, []string{"Movie1", "Tv1", "Song1", "Movie2", "Tv2"}, end.searched, "no search passes the limit")
			require.Equal(t, tt.state, movies.State)
			require.Equal(t, tt.blockedBy, movies.UnavailableInstanceName)
			if tt.extra == nil && tt.rules == nil {
				require.Contains(t, movies.UnavailableCause, "could not add torrent: ", "a recovery keeps the cause of the lost add")
			}
			require.Equal(t, 1, r.clients["Seeds"].Writes("torrents/add"), "qui does not send the lost add again")
			if tt.next == nil {
				require.Zero(t, movies.WaitingTorrents)
				return
			}
			require.Equal(t, 1, movies.WaitingTorrents)
			require.Equal(t, tt.next, r.scan("Movies", "Other", "Third").searched)
			require.Equal(t, len(tt.next), end.run.WaitingTorrents, "the run counts what the next one searches")
		})
	}
}
