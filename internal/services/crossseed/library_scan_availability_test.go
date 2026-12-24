// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/runhistory"
)

func TestLibraryScanAvailability_OneDeadClientLeavesTheOtherSourcesAlone(t *testing.T) {
	for _, tt := range []struct {
		down  string
		cause string
	}{
		{down: "Movies", cause: "Movies was not searched: "},
		{down: "Seeds", cause: "Movies was not searched because Seeds is unavailable: "},
		{down: "Extra", cause: "Movies was not searched because Extra is unavailable: "},
	} {
		t.Run(tt.down, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV", "Seeds", "Extra")
			r.route("Movies", "Seeds")
			r.route("Extra", "Seeds")
			r.hold("Movies", "Movie1", "Movie2")
			r.hold("TV", "Show1", "Show2", "Show3", "Show4", "Show5", "Show6")
			r.down(tt.down)

			first := r.scan("Movies", "TV")

			require.Equal(t, []string{"Show1", "Show2", "Show3", "Show4", "Show5", "Show6"}, first.searched)
			require.Equal(t, models.CrossSeedSearchRunStatusSuccess, first.run.Status)
			require.Equal(t, 6, first.run.CrossSeedsAdded)
			require.Contains(t, first.message(), tt.cause)
			require.Equal(t, map[string]SearchSourceState{"Movies": SearchSourceUnavailable, "TV": SearchSourceCompleted}, first.states())
			require.Equal(t, r.clients[tt.down].id, first.sources["Movies"].UnavailableInstanceID)
			require.Equal(t, tt.down, first.sources["Movies"].UnavailableInstanceName)
			require.NotEmpty(t, first.sources["Movies"].UnavailableCause)
			require.Equal(t, "Seeds", first.sources["Movies"].CrossSeedInstanceName)
			require.Len(t, r.crossSeeds("TV"), 6)
			require.Empty(t, r.crossSeeds("Seeds"))
			require.Empty(t, r.crossSeeds("Movies"), "a routed add never lands on the source")
			require.LessOrEqual(t, r.clients[tt.down].requests.Load(), int32(3), "six turns ask the dead client no more than one start does")

			r.up(tt.down)
			second := r.scan("Movies", "TV")

			require.Equal(t, []string{"Movie1", "Movie2"}, second.searched, "the outage started no cooldown")
			require.Empty(t, second.message())
			require.Equal(t, map[string]SearchSourceState{"Movies": SearchSourceCompleted, "TV": SearchSourceNothingDue}, second.states())
			require.Equal(t, []string{"Movie1", "Movie2"}, r.crossSeeds("Seeds"))
			require.Empty(t, r.crossSeeds("Movies"))
		})
	}
}

func TestLibraryScanAvailability_ASourceRejoinsTheRunThatIsStillSearching(t *testing.T) {
	for _, down := range []string{"Movies", "Seeds", "Extra"} {
		t.Run(down, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV", "Seeds", "Extra")
			r.svc.clientCheckGap = 1
			r.route("Movies", "Seeds")
			r.route("Extra", "Seeds")
			r.hold("Movies", "Movie1", "Movie2")
			r.hold("TV", "Show1", "Show2", "Show3", "Show4", "Show5", "Show6")
			r.down(down)
			r.site.during("Show2", func() { r.up(down) })

			end := r.scan("Movies", "TV")

			require.ElementsMatch(t, []string{"Movie1", "Movie2", "Show1", "Show2", "Show3", "Show4", "Show5", "Show6"}, end.searched)
			require.Equal(t, []string{"Show1", "Show2"}, end.searched[:2])
			require.Equal(t, map[string]SearchSourceState{"Movies": SearchSourceCompleted, "TV": SearchSourceCompleted}, end.states())
			require.Equal(t, down, end.sources["Movies"].UnavailableInstanceName, "the outcome still tells about the outage")
			require.Empty(t, end.message())
			require.Equal(t, 8, end.run.CrossSeedsAdded)
			require.Equal(t, 8, end.run.TotalTorrents)
			require.Equal(t, []string{"Movie1", "Movie2"}, r.crossSeeds("Seeds"))
		})
	}
}

func TestLibraryScanAvailability_FirstSearchesOfARejoinedSourceGoBeforeRepeats(t *testing.T) {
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

	searched := r.scan("Movies", "TV").searched

	require.Len(t, searched, 11)
	rejoined := slices.Index(searched, "Movie1")
	require.Less(t, rejoined, 8, "Movies rejoins while TV still has repeats: %v", searched)
	require.Equal(t, []string{"Movie1", "Movie2", "Movie3"}, searched[rejoined:rejoined+3])
}

func TestLibraryScanAvailability_ADropDuringTheRunIsOneInterruption(t *testing.T) {
	for _, tt := range []struct {
		name  string
		down  string
		gap   int
		cause string
	}{
		{name: "source, seen by the next check", down: "Movies", gap: 1, cause: "Movies was interrupted: "},
		{name: "source, seen by the next read", down: "Movies", cause: "Movies was interrupted: "},
		{name: "destination", down: "Seeds", gap: 1, cause: "Movies was interrupted because Seeds is unavailable: "},
		{name: "linked source", down: "Extra", gap: 1, cause: "Movies was interrupted because Extra is unavailable: "},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV", "Seeds", "Extra")
			r.svc.clientCheckGap = clientCheckGap
			if tt.gap > 0 {
				r.svc.clientCheckGap = 1
			}
			r.route("Movies", "Seeds")
			r.route("Extra", "Seeds")
			r.hold("Movies", "Movie1", "Movie2", "Movie3")
			r.hold("TV", "Show1", "Show2", "Show3")
			r.site.during("Show1", func() { r.down(tt.down) })

			first := r.scan("Movies", "TV")

			require.Equal(t, []string{"Movie1", "Show1", "Show2", "Show3"}, first.searched)
			require.Equal(t, models.CrossSeedSearchRunStatusSuccess, first.run.Status)
			require.Contains(t, first.message(), tt.cause)
			require.Equal(t, 1, strings.Count(first.message(), "interrupted"))
			require.Equal(t, map[string]SearchSourceState{"Movies": SearchSourceInterrupted, "TV": SearchSourceCompleted}, first.states())
			require.Equal(t, 1, first.sources["Movies"].Processed, "torrents that wait do not count as processed")
			require.Zero(t, first.run.TorrentsFailed)
			require.Equal(t, 4, first.run.Processed)
			require.Equal(t, []string{"Movie1"}, r.crossSeeds("Seeds"))

			r.up(tt.down)
			require.Equal(t, []string{"Movie2", "Movie3"}, r.scan("Movies", "TV").searched)
			require.Equal(t, []string{"Movie1", "Movie2", "Movie3"}, r.crossSeeds("Seeds"))
		})
	}
}

func TestLibraryScanAvailability_ADropBetweenSearchAndAddAddsNothing(t *testing.T) {
	for _, tt := range []struct {
		down, reason, detail string
	}{
		{down: "Movies", reason: "request_failed", detail: "failed to get client"},
		{down: "Seeds", reason: "crossseed_instance_unavailable", detail: "Cross-seed instance unavailable: Seeds: "},
		{down: "Extra", reason: "error", detail: "instance unavailable: Extra: "},
	} {
		t.Run(tt.down, func(t *testing.T) {
			r := newClientsRig(t, "Movies", "TV", "Seeds", "Extra")
			r.route("Movies", "Seeds")
			r.route("Extra", "Seeds")
			r.hold("Movies", "Movie1", "Movie2")
			r.hold("TV", "Show1", "Show2")
			r.site.during("Movie1", func() {
				r.down(tt.down)
				_, err := r.sync.GetTorrentRefsFresh(t.Context(), r.clients[tt.down].id, qbittorrent.TorrentRefFilter{})
				if err == nil {
					t.Error("the dead client answered")
				}
			})

			first := r.scan("Movies", "TV")

			require.Equal(t, []string{"Movie1", "Show1", "Show2"}, first.searched)
			require.Equal(t, 2, first.run.CrossSeedsAdded)
			require.Empty(t, r.crossSeeds("Seeds"))
			require.Empty(t, r.crossSeeds("Movies"))
			require.Equal(t, SearchSourceInterrupted, first.sources["Movies"].State)
			page, err := r.svc.SearchRunResults(t.Context(), first.run.ID, runhistory.Query{Limit: runhistory.MaxPageLimit})
			require.NoError(t, err)
			require.Len(t, page.Results, 3)
			require.Equal(t, "Movie1", page.Results[0].Title)
			require.Equal(t, tt.reason, page.Results[0].Reason)
			require.Contains(t, page.Results[0].Detail, tt.detail)

			r.up(tt.down)
			require.Equal(t, []string{"Movie2"}, r.scan("Movies", "TV").searched, "the site already answered for Movie1")
			require.Equal(t, []string{"Movie2"}, r.crossSeeds("Seeds"))
		})
	}
}

func TestLibraryScanAvailability_ADropBeforeTheLibraryLoads(t *testing.T) {
	r := newClientsRig(t, "Movies", "TV")
	r.hold("Movies", "Movie1")
	r.hold("TV", "Show1", "Show2")
	r.sync.reading = func(instanceID int) error {
		if instanceID != r.clients["Movies"].id {
			return nil
		}
		r.down("Movies")
		_, err := r.sync.GetTorrentRefsFresh(t.Context(), instanceID, qbittorrent.TorrentRefFilter{})
		return err
	}

	first := r.scan("Movies", "TV")

	require.Equal(t, []string{"Show1", "Show2"}, first.searched)
	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, first.run.Status)
	require.Equal(t, map[string]SearchSourceState{"Movies": SearchSourceUnavailable, "TV": SearchSourceCompleted}, first.states())
	require.Contains(t, first.message(), "Movies was not searched: ")

	r.sync.reading = nil
	r.up("Movies")
	require.Equal(t, []string{"Movie1"}, r.scan("Movies", "TV").searched)
}
