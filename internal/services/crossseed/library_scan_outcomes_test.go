// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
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
	_, err := r.stores.SetActiveState(t.Context(), r.clients["Off"].id, false)
	require.NoError(t, err)
	r.down("Dead")
	asked := r.clients["Off"].requests.Load()

	end := r.scan("Movies", "Idle", "Empty", "Off", "Dead", "Unmapped")

	require.Equal(t, []string{"Movies1"}, end.searched)
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, end.run.Status)
	require.Equal(t, map[string]SearchSourceState{
		"Movies": SearchSourceCompleted, "Idle": SearchSourceNothingDue, "Empty": SearchSourceNoMatches,
		"Off": SearchSourceDisabled, "Dead": SearchSourceUnavailable, "Unmapped": SearchSourceUnavailable,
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
	_, err := r.stores.SetActiveState(t.Context(), r.clients["Off"].id, false)
	require.NoError(t, err)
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
	require.Equal(t, SearchSourceDisabled, refused.Sources[2].State)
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
	r := newClientsRig(t, "Movies", "TV")
	r.svc.clientCheckGap = 1
	r.hold("Movies", "Movie1", "Movie2")
	r.hold("TV", "Show1", "Show2")
	r.site.during("Show1", func() { r.down("Movies"); r.down("TV") })

	end := r.scan("Movies", "TV")

	require.Equal(t, []string{"Movie1", "Show1"}, end.searched)
	require.Equal(t, models.CrossSeedSearchRunStatusFailed, end.run.Status)
	require.Contains(t, end.message(), "Movies was interrupted: ")
	require.Contains(t, end.message(), "TV was interrupted: ")
	require.Equal(t, []string{"Movie1"}, r.crossSeeds("Movies"))
	require.Empty(t, r.crossSeeds("TV"))
}

func TestLibraryScanAvailability_ACancelStopsWhatIsLeft(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV", "Dead")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1", "Show2", "Show3")
	r.down("Dead")
	r.site.during("Show2", func() { r.svc.CancelSearchRun() })

	end := r.scan("Movies", "TV", "Dead")

	require.Equal(t, []string{"Movie1", "Show1", "Show2"}, end.searched)
	require.Equal(t, models.CrossSeedSearchRunStatusCanceled, end.run.Status)
	require.Equal(t, map[string]SearchSourceState{"Movies": SearchSourceCompleted, "TV": SearchSourceStopped, "Dead": SearchSourceUnavailable}, end.states())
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
	healthy := neededClient{instance: &models.Instance{ID: 1}}
	hung := neededClient{instance: &models.Instance{ID: 2}}
	newChecks := func(asked map[int]int, recoversAfter int) *clientChecks {
		return &clientChecks{gap: clientCheckGap, down: map[clientKey]*clientOutage{}, check: func(ctx context.Context, client neededClient, _ qbittorrent.TorrentFreshness) error {
			asked[client.instance.ID]++
			if client.instance.ID == healthy.instance.ID || asked[client.instance.ID] > recoversAfter {
				return nil
			}
			<-ctx.Done()
			return ctx.Err()
		}}
	}
	t.Run("asks every client at the same time and each one once", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			asked := map[int]int{}
			checks, started := newChecks(asked, 9), time.Now()
			checks.askAll(t.Context(), []neededClient{hung, hung})
			require.Equal(t, clientCheckTimeout, time.Since(started))
			require.Equal(t, map[int]int{2: 1}, asked)
			require.ErrorIs(t, checks.ask(t.Context(), hung, qbittorrent.TorrentsFresh()), context.DeadlineExceeded)
			require.NoError(t, checks.ask(t.Context(), healthy, qbittorrent.TorrentsFresh()))
		})
	})
	t.Run("a dead client never holds up a turn and gets one probe for each gap", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			asked := map[int]int{}
			checks := newChecks(asked, 3)
			checks.askAll(t.Context(), []neededClient{hung})
			started, waited := time.Now(), time.Duration(0)
			for checks.ask(t.Context(), hung, qbittorrent.TorrentsFresh()) != nil {
				require.Equal(t, started.Add(waited), time.Now(), "a check of a dead client returns at once")
				time.Sleep(time.Second)
				waited += time.Second
				synctest.Wait()
			}
			require.Equal(t, 4, asked[hung.instance.ID])
			require.Less(t, waited, 4*(clientCheckGap+clientCheckTimeout))
			require.GreaterOrEqual(t, waited, 3*clientCheckGap)
		})
	})
	t.Run("the end of a run waits only for a probe under way", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			checks := newChecks(map[int]int{}, 1)
			checks.askAll(t.Context(), []neededClient{hung})
			started := time.Now()
			require.False(t, checks.awaitRecovery(t.Context()))
			require.Equal(t, started, time.Now())
			time.Sleep(clientCheckGap)
			require.Error(t, checks.ask(t.Context(), hung, qbittorrent.TorrentsFresh()))
			require.True(t, checks.awaitRecovery(t.Context()))
		})
	})
}
