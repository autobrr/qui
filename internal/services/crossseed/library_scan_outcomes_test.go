// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"slices"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

func TestLibraryScanAvailability_EachDestinationGetsOneAdd(t *testing.T) {
	for _, tt := range []struct {
		name   string
		linked bool
		want   map[string]int
	}{
		{name: "shared destination", linked: true, want: map[string]int{"Movies": 0, "TV": 0, "Seeds": 1}},
		{name: "separate destinations", want: map[string]int{"Movies": 1, "TV": 1, "Seeds": 0}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV", "Seeds")
			if tt.linked {
				r.route("Movies", "Seeds")
				r.route("TV", "Seeds")
			}
			r.hold("Movies", "Shared")
			r.hold("TV", "Shared")
			r.hold("Seeds", "Own")

			end := r.scan("Movies", "TV", "Seeds")

			require.Equal(t, []string{"Shared", "Shared", "Own"}, end.searched, "each source searches for itself, the destination too")
			require.True(t, r.clients["Seeds"].Has(r.site.offers["Own"].hash))
			adds := map[string]int{}
			for name, client := range r.clients {
				adds[name] = client.Writes("torrents/add")
			}
			adds["Seeds"]--
			require.Equal(t, tt.want, adds)
		})
	}
}

func TestLibraryScanAvailability_TellsWhyASourceWasNotSearched(t *testing.T) {
	r := newClientsRig(t, "Movies", "Idle", "Empty", "Off", "Dead", "Unmapped", "Seeds")
	r.settings.Tags = []string{"scan"}
	for _, name := range []string{"Movies", "Idle", "Off", "Dead", "Unmapped"} {
		r.hold(name, name+"1")
		r.tagAll(name, "scan")
	}
	r.hold("Empty", "Untagged")
	require.Equal(t, []string{"Idle1"}, r.scan("Idle", "Empty").searched)
	r.route("Unmapped", "Seeds")
	r.linkMode("Unmapped", false)
	r.turnOff("Off")
	r.down("Dead")
	asked := r.clients["Off"].requests.Load()

	end := r.scan("Movies", "Idle", "Empty", "Off", "Dead", "Unmapped")

	require.Equal(t, []string{"Movies1"}, end.searched)
	require.Equal(t, models.CrossSeedSearchRunStatusPartial, end.run.Status)
	require.Equal(t, map[string]models.SearchSourceState{
		"Movies": models.SearchSourceCompleted, "Idle": models.SearchSourceNothingDue, "Empty": models.SearchSourceNoMatches,
		"Off": models.SearchSourceDisabled, "Dead": models.SearchSourceUnavailable, "Unmapped": models.SearchSourceUnavailable,
	}, end.states())
	require.Contains(t, end.message(), "Dead was not searched: ")
	require.Contains(t, end.message(), "Unmapped was not searched: ")
	require.Contains(t, end.sources["Unmapped"].UnavailableCause, "must use hardlink or reflink mode")
	require.NotContains(t, end.message(), "Off")
	require.Empty(t, end.sources["Off"].UnavailableCause)
	require.Equal(t, asked, r.clients["Off"].requests.Load(), "qui asks nothing of an instance that is turned off")

	r.up("Dead")
	r.linkMode("Unmapped", true)
	require.ElementsMatch(t, []string{"Dead1", "Unmapped1"}, r.scan("Movies", "Idle", "Empty", "Off", "Dead", "Unmapped").searched)
}

func TestLibraryScanAvailability_NoRunWhenNoSourceCanStart(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV", "Off", "Seeds")
	r.route("Movies", "Seeds")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1")
	r.hold("Off", "Off1")
	r.turnOff("Off")
	r.setLastStart(t, 24*time.Hour)
	before, _, err := r.store.LastScheduledSearchRun(t.Context())
	require.NoError(t, err)
	r.down("Seeds")
	r.down("TV")

	_, err = r.svc.startScheduledScan(t.Context(), r.settings, r.selection("Movies", "TV", "Off"))

	refused, ok := errors.AsType[*NoSearchSourceError](err)
	require.True(t, ok, "got %v", err)
	require.ErrorIs(t, err, ErrInvalidRequest)
	require.Len(t, refused.Sources, 3)
	require.Equal(t, "Seeds", refused.Sources[0].UnavailableInstanceName)
	require.Equal(t, "TV", refused.Sources[1].UnavailableInstanceName)
	require.Equal(t, models.SearchSourceDisabled, refused.Sources[2].State)
	require.Contains(t, err.Error(), "Movies was not searched because Seeds is unavailable: ")
	require.Contains(t, err.Error(), "Off is turned off in qui")
	require.Empty(t, r.runs(t))
	require.Empty(t, r.site.searched)
	after, _, err := r.store.LastScheduledSearchRun(t.Context())
	require.NoError(t, err)
	require.Equal(t, before, after)

	r.up("TV")
	require.Equal(t, []string{"Show1"}, r.scan("Movies", "TV", "Off").searched)
	after, _, err = r.store.LastScheduledSearchRun(t.Context())
	require.NoError(t, err)
	require.True(t, after.After(before), "one source that can start moves the clock")
}

func TestLibraryScanAvailability_ARunFailsWhenEverySourceDrops(t *testing.T) {
	for _, tt := range []struct {
		name    string
		drop    func(r *clientsRig, name string)
		message string
	}{
		{name: "offline", drop: (*clientsRig).down, message: "^Movies was interrupted: [^;]+; TV was interrupted: [^;]+$"},
		{name: "turned off in qui", drop: (*clientsRig).turnOff, message: "^every selected instance was turned off in qui$"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV")
			r.svc.clientCheckGap = 1
			r.hold("Movies", "Movie1", "Movie2")
			r.hold("TV", "Show1", "Show2")
			r.site.during("Show1", func() { tt.drop(r, "Movies"); tt.drop(r, "TV") })

			end := r.scan("Movies", "TV")

			require.Equal(t, []string{"Movie1", "Show1"}, end.searched)
			require.Equal(t, models.CrossSeedSearchRunStatusFailed, end.run.Status)
			require.Regexp(t, tt.message, end.message())
			require.Equal(t, []string{"Movie1"}, r.crossSeeds("Movies"))
			require.Empty(t, r.crossSeeds("TV"))
		})
	}
}

func TestLibraryScanAvailability_ACancelStopsWhatIsLeft(t *testing.T) {
	for _, tt := range []struct {
		name, outage string
		start        func(r *clientsRig)
	}{
		{name: "in the last search", start: func(r *clientsRig) { r.site.during("Show1", r.svc.CancelSearchRun) }},
		{name: "in the check after a failed add", outage: "Extra", start: func(r *clientsRig) {
			r.site.during("download Show1", func() { r.failOnce("Extra", func() { r.failOnce("Extra", r.svc.CancelSearchRun) }) })
		}},
		{name: "while qui reads the files for it", start: func(r *clientsRig) {
			r.sync.listing = func(instanceID int, _ bool) error {
				if instanceID != r.clients["TV"].id {
					return nil
				}
				r.svc.CancelSearchRun()
				return context.Canceled
			}
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV", "Dead", "Seeds", "Extra")
			r.route("TV", "Seeds")
			r.route("Extra", "Seeds")
			r.hold("Movies", "Movie1")
			r.hold("TV", "Show1")
			r.down("Dead")
			tt.start(r)

			end := r.scan("Movies", "TV", "Dead")

			require.Equal(t, models.CrossSeedSearchRunStatusCanceled, end.run.Status)
			require.Equal(t, map[string]models.SearchSourceState{"Movies": models.SearchSourceCompleted, "TV": models.SearchSourceStopped, "Dead": models.SearchSourceUnavailable}, end.states())
			require.Equal(t, tt.outage, end.sources["TV"].UnavailableInstanceName)
		})
	}
}

func TestLibraryScanAvailability_AsksNothingWhileTheFeatureIsOff(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV", "Seeds", "Extra")
	r.route("Movies", "Seeds")
	r.route("Extra", "Seeds")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1")
	r.start()
	r.stopRunAtEnd(t)

	_, err := r.svc.startScheduledScan(t.Context(), r.settings, r.selection("Movies", "TV"))

	require.ErrorIs(t, err, ErrInvalidRequest)
	for name, client := range r.clients {
		require.Zero(t, client.requests.Load(), name)
	}
	r.svc.clientCheckGap = 1
	run, err := r.svc.startScheduledScan(t.Context(), r.settings, r.selection("TV"))
	require.NoError(t, err)
	r.waitRunEnd(t)
	run, err = r.store.GetSearchRun(t.Context(), run.ID)
	require.NoError(t, err)
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, run.Status)
	require.Equal(t, []string{"Show1"}, r.crossSeeds("TV"))
	require.Zero(t, r.clients["Extra"].requests.Load())

	r.start(string(experimental.MultiInstanceLibraryScan))
	r.stopRunAtEnd(t)
	require.Contains(t, r.scan("Movies", "TV").searched, "Movie1")
	require.Positive(t, r.clients["Extra"].requests.Load(), "the same selection checks the linked source with the feature on")
}

func TestClientChecks(t *testing.T) {
	healthy, hung := neededClient{instance: &models.Instance{ID: 1}}, neededClient{instance: &models.Instance{ID: 2}}
	alsoHung := neededClient{instance: &models.Instance{ID: 3}}
	newChecks := func(asked *[4]atomic.Int32, recoversAfter int32) *clientChecks {
		return &clientChecks{gap: clientCheckGap, down: map[clientKey]*clientOutage{}, slow: map[clientKey]time.Time{}, answered: make(chan struct{}, 1), check: func(_ context.Context, client neededClient, _ qbittorrent.TorrentFreshness) error {
			if asked[client.instance.ID].Add(1) > recoversAfter || client.instance.ID == healthy.instance.ID {
				return nil
			}
			<-time.After(clientCheckTimeout + 10*time.Second)
			return nil
		}}
	}
	askWithin := func(t *testing.T, checks *clientChecks, patience time.Duration, clients ...neededClient) time.Duration {
		started := time.Now()
		waiting, cancel := context.WithTimeout(t.Context(), patience)
		defer cancel()
		checks.ask(t.Context(), waiting, []sourceNeeds{{clients: clients}}, true, true)
		return time.Since(started)
	}
	t.Run("a check ends at its limit when the client pool does not", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			defer time.Sleep(2 * clientCheckTimeout)
			asked := &[4]atomic.Int32{}
			checks := newChecks(asked, 9)
			require.Equal(t, clientCheckTimeout, askWithin(t, checks, time.Hour, hung, hung, healthy))
			require.Equal(t, int32(1), asked[hung.instance.ID].Load(), "two sources need it, one check asks it")
			time.Sleep(20 * time.Second)
			checks.ask(t.Context(), t.Context(), []sourceNeeds{{clients: []neededClient{hung}}}, true, true)
			_, err := checks.outageOf([]neededClient{healthy, hung})
			require.ErrorIs(t, err, context.DeadlineExceeded, "the late answer does not end the outage")
		})
	})
	t.Run("clients that stop answering together hold up one turn for one short wait", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			defer time.Sleep(2 * clientCheckTimeout)
			checks := newChecks(&[4]atomic.Int32{}, 1)
			require.Equal(t, clientCheckWait, askWithin(t, checks, clientCheckWait, hung, alsoHung, healthy))
			_, err := checks.outageOf([]neededClient{healthy})
			require.NoError(t, err)
			require.Zero(t, askWithin(t, checks, clientCheckWait, hung, alsoHung, healthy))
		})
	})
	t.Run("a hung client costs a healthy route nothing, and a dead Cross-seed instance is one outage", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			defer time.Sleep(2 * clientCheckTimeout)
			seeds, seedsDown := &models.Instance{ID: 4}, &atomic.Bool{}
			checks := newChecks(&[4]atomic.Int32{}, 1)
			hangs := checks.check
			checks.check = func(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error {
				if client.instance != seeds {
					return hangs(ctx, client, freshness)
				}
				time.Sleep(time.Millisecond)
				if seedsDown.Load() {
					return context.Canceled
				}
				return nil
			}
			ask := func() []sourceNeeds {
				needs := []sourceNeeds{
					{clients: []neededClient{healthy, {instance: seeds, lists: true}}, crossSeed: seeds, route: &models.CrossSeedRoute{SourceInstanceID: 1}},
					{clients: []neededClient{hung}},
				}
				waiting, cancel := context.WithTimeout(t.Context(), clientCheckWait)
				defer cancel()
				checks.ask(t.Context(), waiting, needs, true, false)
				return needs
			}
			_, err := checks.outageOf(ask()[0].clients)
			require.NoError(t, err)

			seedsDown.Store(true)
			blocked, err := checks.outageOf(ask()[0].clients)
			require.Error(t, err)
			require.Nil(t, blocked.route, "the outage names the client, not the route")
			seedsDown.Store(false)
			time.Sleep(clientCheckGap)
			ask()
			time.Sleep(time.Second)
			_, err = checks.outageOf(ask()[0].clients)
			require.NoError(t, err, "the route waits for no gap of its own")
		})
	})
	t.Run("a route that is slow each time gets its turn, and waits for no other client", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			defer time.Sleep(2 * clientCheckTimeout)
			checks, started := newChecks(&[4]atomic.Int32{}, 9), time.Now()
			hangs := checks.check
			checks.check = func(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error {
				if client.route != nil {
					time.Sleep(5 * time.Second)
				}
				return hangs(ctx, client, freshness)
			}
			blocked := func(alone bool) bool {
				needs := []sourceNeeds{
					{clients: []neededClient{healthy}, crossSeed: healthy.instance, route: &models.CrossSeedRoute{SourceInstanceID: 1}},
					{clients: []neededClient{hung}},
				}
				waiting, cancel := context.WithTimeout(t.Context(), clientCheckWait)
				defer cancel()
				checks.ask(t.Context(), waiting, needs, false, alone)
				_, err := checks.outageOf(needs[0].clients)
				return err != nil
			}
			require.True(t, blocked(false))
			require.True(t, checks.awaitRecovery(t.Context()))
			require.Equal(t, 5*time.Second, time.Since(started))
			require.False(t, blocked(false), "the check before the turn")
			require.False(t, blocked(true), "the check before the search")
			require.Equal(t, 5*time.Second, time.Since(started))
			require.False(t, checks.awaitRecovery(t.Context()))
			require.Equal(t, clientCheckTimeout, time.Since(started))
		})
	})
	t.Run("a slow client keeps every source that needs it in the run, and only they wait for it", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			defer time.Sleep(2 * clientCheckTimeout)
			checks, slow, takes, reads := newChecks(&[4]atomic.Int32{}, 9), 3*time.Second, atomic.Int64{}, atomic.Int32{}
			takes.Store(int64(slow))
			checks.check = func(_ context.Context, _ neededClient, freshness qbittorrent.TorrentFreshness) error {
				if freshness == qbittorrent.TorrentsFresh() {
					reads.Add(1)
				}
				time.Sleep(time.Duration(takes.Load()))
				return nil
			}
			const regular, forced, itsTurn = "regular", "forced", "its turn"
			blocks := func(waits time.Duration, check string) bool {
				started, sources := time.Now(), 2
				if check == itsTurn {
					sources = 1
				}
				waiting, cancel := context.WithTimeout(t.Context(), clientCheckWait)
				defer cancel()
				checks.ask(t.Context(), waiting, slices.Repeat([]sourceNeeds{{clients: []neededClient{healthy}}}, sources), check == forced, check == itsTurn)
				require.Equal(t, waits, time.Since(started))
				_, err := checks.outageOf([]neededClient{healthy})
				return err != nil
			}
			require.True(t, blocks(clientCheckWait, regular))
			time.Sleep(time.Minute)
			require.False(t, blocks(0, regular), "the first source to ask takes no answer from the second")
			require.False(t, blocks(slow, itsTurn), "a search needs an answer from now")
			time.Sleep(clientAnswerAge - time.Nanosecond)
			require.False(t, blocks(0, itsTurn))
			time.Sleep(time.Nanosecond)
			require.False(t, blocks(slow, itsTurn), "an answer is good until it is that old")
			require.Zero(t, reads.Load())
			require.False(t, blocks(0, forced), "a source that does not need it waits for nothing")
			require.False(t, blocks(0, forced))
			require.False(t, blocks(slow, itsTurn))
			require.Equal(t, int32(1), reads.Load(), "after a forced check its turn takes no older answer")
			takes.Store(0)
			require.False(t, blocks(0, forced))
			require.False(t, blocks(0, itsTurn))
			takes.Store(int64(slow))
			require.False(t, blocks(0, regular), "one quick answer does not make it quick")
			require.False(t, blocks(0, itsTurn))
			takes.Store(int64(clientCheckTimeout + 10*time.Second))
			checks.atLimit = true
			require.False(t, blocks(clientCheckWait, forced), "no turn comes after the last check, so it asks and says nothing about a slow answer")
			checks.atLimit = false
			require.False(t, blocks(0, forced))
			require.True(t, blocks(clientCheckTimeout, itsTurn))
			require.True(t, blocks(0, forced), "a client that hangs costs its long wait once")
			takes.Store(0)
			time.Sleep(clientCheckGap)
			require.True(t, blocks(0, regular))
			time.Sleep(time.Second)
			require.False(t, blocks(0, regular))
			takes.Store(int64(clientCheckTimeout))
			require.True(t, blocks(clientCheckWait, regular), "after a failure it counts as any other client")
			clear(checks.down)
			takes.Store(int64(clientCheckWait / 2))
			require.False(t, blocks(clientCheckWait/2, regular))
			require.False(t, blocks(0, regular), "half of the wait is slow")
			checks.forget(healthy.instance.ID)
			takes.Store(int64(clientCheckTimeout))
			require.True(t, blocks(clientCheckWait, forced), "a client that made an add fail does not count as slow")
		})
	})
	t.Run("a dead client gets one probe for each gap", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			defer time.Sleep(2 * clientCheckTimeout)
			asked := &[4]atomic.Int32{}
			checks, started := newChecks(asked, 3), time.Now()
			for down := true; down; _, down = checks.down[hung.key()] {
				require.LessOrEqual(t, askWithin(t, checks, clientCheckWait, hung), clientCheckWait)
				time.Sleep(time.Second)
				synctest.Wait()
			}
			require.Equal(t, int32(4), asked[hung.instance.ID].Load())
			require.Less(t, time.Since(started), 4*(clientCheckGap+clientCheckTimeout))
			require.GreaterOrEqual(t, time.Since(started), 3*clientCheckGap)
		})
	})
	t.Run("the end of a run waits only for a check under way, and a cancel ends that wait", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			defer time.Sleep(2 * clientCheckTimeout)
			checks := newChecks(&[4]atomic.Int32{}, 1)
			askWithin(t, checks, time.Hour, hung)
			started := time.Now()
			require.False(t, checks.awaitRecovery(t.Context()))
			require.Equal(t, started, time.Now())
			time.Sleep(clientCheckGap)
			askWithin(t, checks, clientCheckWait, hung)
			require.True(t, checks.awaitRecovery(t.Context()))

			checks = newChecks(&[4]atomic.Int32{}, 9)
			ctx, cancel := context.WithCancel(t.Context())
			time.AfterFunc(time.Second, cancel)
			started = time.Now()
			checks.ask(ctx, ctx, []sourceNeeds{{clients: []neededClient{hung}}}, true, true)
			require.Equal(t, time.Second, time.Since(started))
			require.False(t, checks.awaitRecovery(ctx))
			require.Equal(t, time.Second, time.Since(started))
		})
	})
}
