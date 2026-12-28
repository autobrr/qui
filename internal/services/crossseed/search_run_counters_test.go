// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
)

func TestFinishSearchCandidate_BucketsReconcileWithProcessed(t *testing.T) {
	t.Parallel()
	service, state, _ := newEnsembleSearchState(t, nil, false)

	candidates := []struct {
		crossSeedsAdded int
		failed          bool
	}{
		{crossSeedsAdded: 3, failed: false},
		{crossSeedsAdded: 1, failed: true},
		{crossSeedsAdded: 0, failed: true},
		{crossSeedsAdded: 0, failed: false},
	}
	source := &searchSource{}
	for _, c := range candidates {
		state.run.Processed++
		state.run.CrossSeedsAdded += c.crossSeedsAdded
		service.finishSearchCandidate(t.Context(), state, source, c.crossSeedsAdded, c.failed)
	}

	run := state.run
	require.Equal(t, 4, run.CrossSeedsAdded)
	require.Equal(t, 2, run.TorrentsWithCrossSeeds)
	require.Equal(t, 1, run.TorrentsFailed, "a candidate with one add and one failure is not a failed candidate")
	require.Equal(t, 1, run.TorrentsSkipped)
	require.Equal(t, models.SearchRunSource{TorrentsWithCrossSeeds: 2, TorrentsFailed: 1, TorrentsSkipped: 1}, source.status)
	require.Equal(t, run.Processed, run.TorrentsWithCrossSeeds+run.TorrentsFailed+run.TorrentsSkipped)
}

func TestApplyEnsembleSearchResults_AddAfterFailureCountsAsAdded(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	service, state, _ := newEnsembleSearchState(t, nil, true)
	indexers, jobID, baseURL := searchWithHistory(t, []int{10, 11})
	service.jackettService = indexers
	applies := 0
	service.injection = newInjectionStandIn(func(context.Context, *CrossSeedRequest) (*CrossSeedResponse, error) {
		applies++
		if applies == 1 {
			return &CrossSeedResponse{Results: []InstanceCrossSeedResult{{Status: runresult.Error, Message: "add failed"}}}, nil
		}
		return &CrossSeedResponse{Success: true}, nil
	})

	key := ensembleGroupKey{normalizedTitle: service.stringNormalizer.Normalize("Show Title"), season: 1}
	group := &qbt.Torrent{Hash: ensembleSeasonPseudoHash(key), Name: "Show Title S01", Progress: 1.0}
	results := []jackett.SearchResult{
		{Indexer: "Example", IndexerID: 10, Title: "Show.Title.S01.1080p.WEB.H264-A", GUID: "a", DownloadURL: baseURL + "/a.torrent"},
		{Indexer: "Other", IndexerID: 11, Title: "Show.Title.S01.720p.WEB.H264-B", GUID: "b", DownloadURL: baseURL + "/b.torrent"},
	}
	source := &searchSource{instanceID: state.opts.InstanceID}
	state.run.Processed++
	service.applyEnsembleSearchResults(ctx, state, searchCandidate{source, group}, key, "query", &jackett.SearchResponse{JobID: jobID, Results: results}, time.Now().UTC())

	run := state.run
	require.Equal(t, 2, applies)
	require.Equal(t, map[int]string{10: "failed", 11: "added"}, historyBadges(t, indexers, jobID))
	require.Equal(t, 1, run.CrossSeedsAdded)
	require.Equal(t, 1, run.TorrentsWithCrossSeeds)
	require.Equal(t, 1, source.status.CrossSeedsAdded)
	require.Equal(t, 0, run.TorrentsFailed)
	require.Equal(t, 0, run.TorrentsSkipped)
	require.Equal(t, run.Processed, run.TorrentsWithCrossSeeds+run.TorrentsFailed+run.TorrentsSkipped)

	recorded := searchResultsOf(state)
	reasons := make([]runresult.Reason, 0, len(recorded))
	for _, r := range recorded {
		reasons = append(reasons, r.Reason)
	}
	require.Equal(t, []runresult.Reason{runresult.Error, runresult.Added}, reasons)
}
