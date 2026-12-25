// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/runhistory"
)

func TestLibraryScanAvailability_ADeadLinkedSourceLeavesTheOtherSourcesAlone(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV", "Seeds", "Extra")
	r.route("Movies", "Seeds")
	r.route("Extra", "Seeds")
	r.hold("Movies", "Movie1", "Movie2")
	r.hold("TV", "Show1", "Show2", "Show3", "Show4", "Show5", "Show6")
	r.down("Extra")

	first := r.scan("Movies", "TV")

	require.Equal(t, []string{"Show1", "Show2", "Show3", "Show4", "Show5", "Show6"}, first.searched)
	require.Equal(t, models.CrossSeedSearchRunStatusPartial, first.run.Status)
	require.Equal(t, 6, first.run.CrossSeedsAdded)
	require.Contains(t, first.message(), "Movies was not searched because Extra is unavailable: ")
	require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceUnavailable, "TV": models.SearchSourceCompleted}, first.states())
	require.Equal(t, r.clients["Extra"].id, first.sources["Movies"].UnavailableInstanceID)
	require.Equal(t, "Extra", first.sources["Movies"].UnavailableInstanceName)
	require.NotEmpty(t, first.sources["Movies"].UnavailableCause)
	require.Equal(t, "Seeds", first.sources["Movies"].CrossSeedInstanceName)
	require.Len(t, r.crossSeeds("TV"), 6)
	require.Empty(t, r.crossSeeds("Seeds"))
	require.Empty(t, r.crossSeeds("Movies"), "a routed add never lands on the source")
	require.LessOrEqual(t, r.clients["Extra"].requests.Load(), int32(3), "six turns ask the dead client no more than one start does")

	r.up("Extra")
	second := r.scan("Movies", "TV")

	require.Equal(t, []string{"Movie1", "Movie2"}, second.searched, "the outage started no cooldown")
	require.Empty(t, second.message())
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, second.run.Status)
	require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceCompleted, "TV": models.SearchSourceNothingDue}, second.states())
	require.Equal(t, []string{"Movie1", "Movie2"}, r.crossSeeds("Seeds"))
	require.Empty(t, r.crossSeeds("Movies"))
}

func TestLibraryScanAvailability_ASourceThatRejoinsTheRunSearchesBeforeRepeats(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV")
	r.svc.clientCheckGap = 1
	r.hold("Movies", "Movie1", "Movie2", "Movie3")
	r.hold("TV", "Show1", "Show2", "Show3", "Show4", "Show5", "Show6", "Show7", "Show8")
	refs, err := r.sync.GetTorrentRefsFresh(t.Context(), r.clients["TV"].id, qbittorrent.TorrentRefFilter{})
	require.NoError(t, err)
	for _, torrent := range refs {
		_, err := r.db.ExecContext(t.Context(), "INSERT INTO cross_seed_search_history (instance_id, torrent_hash, last_searched_at) VALUES (?, ?, ?)",
			r.clients["TV"].id, torrent.Hash, time.Now().Add(-48*time.Hour).UTC())
		require.NoError(t, err)
	}
	r.down("Movies")
	r.site.during("Show2", func() { r.up("Movies") })

	end := r.scan("Movies", "TV")

	require.Len(t, end.searched, 11)
	rejoined := slices.Index(end.searched, "Movie1")
	require.Less(t, rejoined, 8, "Movies rejoins while TV still has repeats: %v", end.searched)
	require.Equal(t, []string{"Movie1", "Movie2", "Movie3"}, end.searched[rejoined:rejoined+3])
	require.Equal(t, 11, end.run.TotalTorrents)
	require.Equal(t, 11, end.run.CrossSeedsAdded)
	require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceCompleted, "TV": models.SearchSourceCompleted}, end.states())
	require.Equal(t, "Movies", end.sources["Movies"].UnavailableInstanceName, "the outcome still tells about the outage")
	require.Empty(t, end.message())
}

func TestLibraryScanAvailability_ADropDuringTheRunIsOneInterruption(t *testing.T) {
	for _, tt := range []struct {
		name     string
		down     string
		gap      time.Duration
		inSearch bool
		cause    string
	}{
		{name: "seen by the next check", down: "Seeds", gap: 1, cause: "Movies was interrupted because Seeds is unavailable: "},
		{name: "seen by the next read", down: "Movies", cause: "Movies was interrupted: "},
		{name: "seen by the search itself", down: "Movies", inSearch: true, cause: "Movies was interrupted: "},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV", "Seeds")
			r.svc.clientCheckGap = tt.gap
			r.route("Movies", "Seeds")
			r.hold("Movies", "Movie1", "Movie2", "Movie3")
			r.hold("TV", "Show1", "Show2", "Show3")
			r.site.during("Show1", func() {
				if !tt.inSearch {
					r.down(tt.down)
					return
				}
				r.sync.listing = func(instanceID int, forScope bool) error {
					if forScope || instanceID != r.clients[tt.down].id {
						return nil
					}
					r.drop(tt.down)
					return http.ErrHandlerTimeout
				}
			})

			first := r.scan("Movies", "TV")

			require.Equal(t, []string{"Movie1", "Show1", "Show2", "Show3"}, first.searched)
			require.Equal(t, models.CrossSeedSearchRunStatusPartial, first.run.Status)
			require.Equal(t, 1, strings.Count(first.message(), tt.cause))
			require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceInterrupted, "TV": models.SearchSourceCompleted}, first.states())
			require.Equal(t, 1, first.sources["Movies"].Processed, "torrents that wait do not count as processed")
			require.Zero(t, first.run.TorrentsFailed)
			require.Equal(t, 4, first.run.Processed)
			require.Equal(t, []string{"Movie1"}, r.crossSeeds("Seeds"))

			r.sync.listing = nil
			r.up(tt.down)
			require.Equal(t, []string{"Movie2", "Movie3"}, r.scan("Movies", "TV").searched)
			require.Equal(t, []string{"Movie1", "Movie2", "Movie3"}, r.crossSeeds("Seeds"))
		})
	}
}

func TestLibraryScanAvailability_TheAddReadsWhatTheLinkedClientsHoldNow(t *testing.T) {
	for _, tt := range []struct {
		name           string
		down           string
		reason, detail string
		state          models.SearchSourceState
	}{
		{name: "a linked source is gone", down: "Extra", reason: "error", detail: "instance unavailable: Extra: ", state: models.SearchSourceInterrupted},
		{name: "a linked source got the torrent", reason: "exists", detail: "Torrent already exists in Source instance Extra", state: models.SearchSourceCompleted},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "Idle", "Seeds", "Extra")
			r.route("Movies", "Seeds")
			r.route("Extra", "Seeds")
			r.hold("Movies", "Movie1", "Movie2")
			r.settings.ScheduleMaxSearches = 1
			r.site.during("Movie1", func() {
				r.clients["Extra"].Seed(r.site.offers["Movie1"].data, r.clients["Extra"].savePath)
				if tt.down != "" {
					r.failOnce(tt.down, func() { r.down(tt.down) })
				}
			})

			first := r.scan("Movies", "Idle")

			require.Equal(t, []string{"Movie1"}, first.searched)
			require.Zero(t, first.run.CrossSeedsAdded)
			require.Empty(t, r.crossSeeds("Seeds"))
			require.Equal(t, tt.state, first.sources["Movies"].State)
			page, err := r.svc.SearchRunResults(t.Context(), first.run.ID, runhistory.Query{Limit: runhistory.MaxPageLimit})
			require.NoError(t, err)
			require.Len(t, page.Results, 1)
			require.Equal(t, tt.reason, page.Results[0].Reason)
			require.Contains(t, page.Results[0].Detail, tt.detail)

			if tt.down != "" {
				r.up(tt.down)
			}
			require.Equal(t, []string{"Movie2"}, r.scan("Movies", "Idle").searched, "the site already answered for Movie1")
			require.Equal(t, []string{"Movie2"}, r.crossSeeds("Seeds"))
		})
	}
}

func TestLibraryScanAvailability_ADropBeforeTheFirstSearch(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1", "Show2")
	r.sync.reading = func(instanceID int) error {
		if instanceID == r.clients["TV"].id {
			r.drop("Movies")
		}
		return nil
	}

	first := r.scan("Movies", "TV")

	require.Equal(t, []string{"Show1", "Show2"}, first.searched)
	require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceUnavailable, "TV": models.SearchSourceCompleted}, first.states(), "a loaded library is not a search")
	require.Contains(t, first.message(), "Movies was not searched: ")
	require.Zero(t, first.sources["Movies"].Processed)

	r.sync.reading = nil
	r.up("Movies")
	require.Equal(t, []string{"Movie1"}, r.scan("Movies", "TV").searched)
}

func TestLibraryScanAvailability_TheRunWaitsForACheckUnderWay(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV")
	r.svc.clientCheckGap = 1
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1", "Show2")
	r.down("Movies")
	r.site.during("Show1", func() { r.drop("Movies"); r.up("Movies") })

	end := r.scan("Movies", "TV")

	require.ElementsMatch(t, []string{"Show1", "Show2", "Movie1"}, end.searched)
	require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceCompleted, "TV": models.SearchSourceCompleted}, end.states())
}

func TestLibraryScanAvailability_AnAddKeepsTheClientThatFailed(t *testing.T) {
	r := newClientsRig(t, "Movies", "Seeds", "Extra")
	r.route("Movies", "Seeds")
	r.route("Extra", "Seeds")
	refresh := func(reads *linkedReads) *sourceBlocker {
		require.Error(t, reads.refresh(t.Context(), r.parts.CrossSeedRoutes, r.clients["Seeds"].id))
		return reads.outage
	}
	canceled, cancel := context.WithCancel(t.Context())
	cancel()
	extra, reads := &models.Instance{ID: r.clients["Extra"].id, Name: "Extra"}, &linkedReads{}
	reads.note(canceled, extra, context.Canceled)
	require.Nil(t, reads.outage, "a cancel is no outage")
	reads.noteAdd(t.Context(), io.ErrUnexpectedEOF)
	require.Nil(t, reads.outage, "nor is an add without a checked receiver")
	require.Nil(t, refresh(reads), "nor is a read that got no time")
	reads.noteAdd(canceled, io.ErrUnexpectedEOF)
	reads.noteAdd(t.Context(), qbt.ErrUnexpectedStatus)
	require.Nil(t, reads.outage, "nor is an answer that refuses the add")
	reads.noteAdd(t.Context(), io.ErrUnexpectedEOF)
	require.Equal(t, "Seeds", reads.outage.instanceName, "an answer that breaks off is one")

	route, err := r.svc.placement.routeOf(t.Context(), r.clients["Movies"].id, &linkedReads{})
	require.NoError(t, err)
	_, _, refused := r.svc.placement.loadSource(t.Context(), route, r.clients["Movies"].id)
	require.False(t, refused)
	r.down("Extra")
	reads = &linkedReads{left: time.Minute}
	require.Equal(t, "Extra", refresh(reads).instanceName)
	r.up("Extra")
	r.drop("Seeds")
	require.Equal(t, "Extra", refresh(reads).instanceName, "the first outage stays")
	source := &searchSource{}
	r.svc.noteApply(source, reads, true)
	r.svc.noteBlocker(source, blockedBy(extra, qbittorrent.ErrInstanceInBackoff))
	require.Equal(t, reads.outage.cause, source.status.UnavailableCause, "a later check that qui did not send tells less")
	reads = &linkedReads{}
	_, err = r.svc.placement.routeOf(t.Context(), r.clients["Movies"].id, reads)
	require.Error(t, err)
	require.Equal(t, "Seeds", reads.outage.instanceName)
	_, _, refused = r.svc.placement.checkVisible(t.Context(), route, fsops.HostPaths, r.links(), filepath.Join(r.links(), "Movie1", "Movie1.flac"))
	require.True(t, refused)
	require.Equal(t, "Seeds", route.linkedReads.outage.instanceName)
	r.turnOff("Seeds")
	require.Nil(t, refresh(&linkedReads{left: time.Minute}), "nor is an instance that is turned off")
}

func TestLibraryScanAvailability_OnlyTheSourceThatGoesNextAsksItsSlowClient(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV", "Seeds", "Extra")
	r.route("Movies", "Seeds")
	r.route("Extra", "Seeds")
	opts := SearchRunOptions{InstanceIDs: r.selection("Movies", "TV")}
	state := &searchRunState{run: &models.CrossSeedSearchRun{}, opts: opts, sources: opts.newSources(), clients: r.svc.newClientChecks()}
	movies := state.sources[0]
	for _, source := range state.sources {
		source.loaded, source.queue = true, []*qbt.Torrent{{Hash: strings.Repeat("a", 40)}}
	}
	extra, asked := neededClient{instance: &models.Instance{ID: r.clients["Extra"].id, Name: "Extra"}}, atomic.Int32{}
	state.clients.check = func(_ context.Context, client neededClient, _ qbittorrent.TorrentFreshness) error {
		if client.key() == extra.key() {
			asked.Add(1)
		}
		return nil
	}
	asks := func(call func()) int32 {
		asked.Store(0)
		call()
		return asked.Load()
	}
	refresh := func() {
		state.clients.reread = true
		require.NoError(t, r.svc.checkSources(t.Context(), state))
	}
	turn := func() {
		movies.index = 1
		require.False(t, r.svc.deferCandidate(t.Context(), state, searchCandidate{source: movies}, false))
		movies.index = 0
	}
	state.clients.slow[extra.key()] = time.Now()

	require.Zero(t, asks(refresh))
	require.Equal(t, int32(1), asks(turn), "its turn asks after a forced check")
	require.Zero(t, asks(turn), "and takes that answer for a while")
	require.Equal(t, int32(1), asks(func() {
		movies.suspect = true
		require.NoError(t, r.svc.settleSource(t.Context(), state, movies))
	}), "so does the check of a failed add in the pause")

	r.svc.noteApply(movies, &linkedReads{outage: blockedBy(extra.instance, io.ErrUnexpectedEOF)}, true)
	require.Equal(t, int32(1), asks(refresh), "the client that made an add fail is asked at once")
	state.clients.slow[extra.key()] = time.Now()
	require.Zero(t, asks(refresh), "but only once")
	movies.failedOn = extra.instance.ID
	require.Equal(t, int32(1), asks(func() { r.svc.stopAtSearchLimit(t.Context(), state) }), "no turn comes after the search limit")
	require.Contains(t, state.clients.slow, extra.key(), "there a late answer from a slow client is no outage, also after a lost add")
}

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
		movies        []string
		answer, extra error
		cancel        bool
		state         models.SearchSourceState
		blockedBy     string
		next          []string
	}{
		{name: "nothing is left to search", movies: []string{"Movie1", "Movie2"}, state: models.SearchSourceCompleted, blockedBy: "Seeds", next: []string{"Song2", "Tv3"}},
		{name: "a torrent still waits", movies: []string{"Movie1", "Movie2", "Movie3"}, state: models.SearchSourceCompleted, blockedBy: "Seeds", next: []string{"Song2", "Movie3", "Tv3"}},
		{name: "the client is still down", movies: []string{"Movie1", "Movie2", "Movie3"}, answer: io.ErrUnexpectedEOF, state: models.SearchSourceInterrupted, blockedBy: "Seeds"},
		{name: "a linked source is down now", movies: []string{"Movie1", "Movie2", "Movie3"}, extra: io.ErrUnexpectedEOF, state: models.SearchSourceInterrupted, blockedBy: "Extra"},
		{name: "a cancel comes first", movies: []string{"Movie1", "Movie2", "Movie3"}, cancel: true, state: models.SearchSourceInterrupted, blockedBy: "Seeds"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "Other", "Third", "Seeds", "Extra")
			r.route("Movies", "Seeds")
			r.route("Extra", "Seeds")
			r.hold("Movies", tt.movies...)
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
				checks.ask(t.Context(), noWait, []sourceNeeds{{clients: []neededClient{seeds}}}, true, true)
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
			if tt.extra == nil {
				require.Contains(t, movies.UnavailableCause, "could not add torrent: ", "a recovery keeps the cause of the lost add")
			}
			require.Equal(t, 1, r.clients["Seeds"].Writes("torrents/add"), "qui does not send the lost add again")
			if tt.next == nil {
				require.Zero(t, movies.WaitingTorrents)
				return
			}
			require.Equal(t, len(tt.movies)-2, movies.WaitingTorrents)
			require.Equal(t, tt.next, r.scan("Movies", "Other", "Third").searched)
			require.Equal(t, len(tt.next), end.run.WaitingTorrents, "the run counts what the next one searches")
		})
	}
}

func TestLibraryScanAvailability_AFinishedSourceIsAskedAgainOnlyWhenItsClientIsBack(t *testing.T) {
	r := newClientsRig(t, "TV", "Movies", "Seeds")
	r.route("Movies", "Seeds")
	opts := SearchRunOptions{InstanceIDs: r.selection("TV", "Movies")}
	state := &searchRunState{run: &models.CrossSeedSearchRun{}, opts: opts, sources: opts.newSources(), clients: r.svc.newClientChecks(), queue: models.LibraryScanRepeats, history: &collectedResults{}}
	tv, movies := state.sources[0], state.sources[1]
	tv.loaded, state.source = true, movies
	movies.loaded, movies.searched, movies.queue, movies.index, movies.status.TotalTorrents = true, true, []*qbt.Torrent{{Hash: strings.Repeat("a", 40)}}, 1, 1
	seeds, own, asked := neededClient{instance: &models.Instance{ID: r.clients["Seeds"].id, Name: "Seeds"}, lists: true}, neededClient{instance: &models.Instance{ID: movies.instanceID, Name: "Movies"}}, atomic.Int32{}
	state.clients.check = func(context.Context, neededClient, qbittorrent.TorrentFreshness) error { asked.Add(1); return nil }
	state.clients.passedAt = time.Now().Add(time.Hour)
	lose := func(client neededClient, outage *clientOutage) {
		clear(state.clients.down)
		state.clients.down[client.key()] = outage
		r.svc.noteBlocker(movies, r.svc.blockerOf(state.clients, movies, &sourceNeeds{source: &models.Instance{IsActive: true}, clients: []neededClient{client}}))
		asked.Store(0)
	}
	next := func() {
		_, found, err := r.svc.nextTurnCandidate(t.Context(), state)
		require.NoError(t, err)
		require.False(t, found)
	}

	lose(own, &clientOutage{err: errNoAnswerYet})
	lose(seeds, &clientOutage{err: errNoAnswerYet})
	require.Equal(t, "Seeds", movies.status.UnavailableInstanceName, "another client has its own outage")
	lose(seeds, &clientOutage{err: io.ErrUnexpectedEOF, retryAt: time.Now().Add(time.Hour)})
	next()
	state.clients.reread = true
	next()
	require.Equal(t, models.SearchSourceInterrupted, movies.status.State)
	require.Equal(t, io.ErrUnexpectedEOF.Error(), movies.status.UnavailableCause, "an answer replaces the cause")
	require.Zero(t, asked.Load(), "nobody asks for a source that has nothing left to search")

	late := make(chan clientAnswer, 1)
	lose(seeds, &clientOutage{err: errNoAnswerYet, probe: late})
	require.Equal(t, io.ErrUnexpectedEOF.Error(), movies.status.UnavailableCause)
	late <- clientAnswer{took: clientCheckWait, at: time.Now()}
	require.NoError(t, r.svc.checkSources(t.Context(), state))
	require.Equal(t, models.SearchSourceCompleted, movies.status.State, "a late answer counts before the run ends")
	require.Same(t, movies, state.source, "it opens no queue again")
	require.Equal(t, models.LibraryScanRepeats, state.queue)
	asked.Store(0)
	next()
	require.Zero(t, asked.Load())

	lose(seeds, &clientOutage{err: errNoAnswerYet})
	require.Equal(t, "qBittorrent did not answer in time", movies.status.UnavailableCause, "a new outage does not take the cause of an old one")
	tv.loaded, state.clients.reread = false, true
	r.sync.reading = func(int) error { delete(state.clients.down, seeds.key()); return nil }
	next()
	require.Equal(t, models.SearchSourceCompleted, movies.status.State, "it came back during the last pass over the others")
}
