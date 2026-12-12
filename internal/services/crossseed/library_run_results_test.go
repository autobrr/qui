// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
)

func TestLibraryScanRunResultsReadBackThroughTheRunHistory(t *testing.T) {
	feed := newTorznabLog(t)
	unmatched := movieAddedDaysAgo(1, "Quiet.Orchard.2019.1080p.WEB-DL.H.264-KIRI", 1)
	broken := movieAddedDaysAgo(2, "Lantern.Bay.2022.1080p.WEB-DL.H.264-KIRI", 2)
	f := newScheduledRunFixture(t, "library-run-results", []qbt.Torrent{unmatched, broken}, nil, feed)
	delete(f.svc.syncManager.(*hashFilteringSyncManager).filesByHash, broken.Hash)

	run, err := f.env.store.CreateSearchRun(t.Context(), &models.CrossSeedSearchRun{
		InstanceID: f.env.instanceID,
		Kind:       models.CrossSeedSearchRunKindManual,
		Status:     models.CrossSeedSearchRunStatusRunning,
		StartedAt:  time.Now().UTC(),
	})
	require.NoError(t, err)
	state := &searchRunState{
		history:                   f.svc.libraryRunHistory(run.ID),
		run:                       run,
		opts:                      SearchRunOptions{InstanceID: f.env.instanceID, CooldownMinutes: minSearchCooldownMinutes},
		gazelleClients:            &gazelleClientSet{byHost: map[string]*gazellemusic.Client{}},
		resolvedTorznabIndexerIDs: f.env.indexerIDs,
	}
	runSearchLoopToCompletion(t, f.svc, state)
	f.svc.finalizeSearchRun(state, false)

	page, err := f.svc.SearchRunResults(context.Background(), run.ID, runhistory.Query{})
	require.NoError(t, err)
	byTorrent := map[string]runhistory.Line{}
	for _, line := range page.Results {
		byTorrent[line.TorrentName] = line
	}
	require.Len(t, byTorrent, 2)

	nothingFound := byTorrent[unmatched.Name]
	require.Equal(t, runresult.ClassSkipped, nothingFound.Class)
	require.Equal(t, runresult.NoMatch.Code(), nothingFound.Reason)
	require.Equal(t, "Torznab (no results)", nothingFound.Detail)
	require.Empty(t, nothingFound.Title, "a Search candidate with nothing found leads with its own name")

	failed := byTorrent[broken.Name]
	require.Equal(t, runresult.ClassFailed, failed.Class)
	require.Equal(t, runresult.SearchFailed.Code(), failed.Reason)
	require.NotEmpty(t, failed.Detail, "the error text is the detail of the result")

	require.Equal(t, runhistory.ClassCounts{Skipped: 1, Failed: 1}, page.ClassCounts)
	list, err := f.svc.ListSearchRuns(t.Context(), f.env.instanceID, models.CrossSeedRunFilterFailed, 10, 0)
	require.NoError(t, err)
	require.Len(t, list.Runs, 1, "a run with a failed result is under the Failed filter")
	require.Equal(t, page.ClassCounts, list.Runs[0].Counts)
}
