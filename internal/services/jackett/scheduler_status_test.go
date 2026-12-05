// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"context"
	"net/url"
	"testing"
	"testing/synctest"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestSchedulerGetStatusShowsWhatEachJobSearchesFor(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := newSearchScheduler(nil, 10)
		defer s.Stop()

		release := make(chan struct{})
		exec := func(ctx context.Context, _ []*models.TorznabIndexer, _ url.Values, _ *searchContext) ([]Result, []int, error) {
			select {
			case <-release:
			case <-ctx.Done():
			}
			return nil, nil, nil
		}

		searchJob, err := s.Submit(t.Context(), SubmitRequest{
			Indexers: []*models.TorznabIndexer{{ID: 1, Name: "one"}},
			Meta:     &searchContext{originalQuery: "Show Name S01", releaseName: "Show.Name.S01.1080p.WEB-DL-GRP"},
			ExecFn:   exec,
		})
		require.NoError(t, err)

		feedJob, err := s.Submit(t.Context(), SubmitRequest{
			Indexers: []*models.TorznabIndexer{{ID: 2, Name: "two"}},
			ExecFn:   exec,
		})
		require.NoError(t, err)

		synctest.Wait()

		jobs := make(map[uint64]SchedulerJobStatus)
		for _, job := range s.GetStatus().ActiveJobs {
			jobs[job.JobID] = job
		}
		close(release)

		require.Contains(t, jobs, searchJob)
		require.Contains(t, jobs, feedJob)
		assert.Equal(t, "Show Name S01", jobs[searchJob].Query)
		assert.Equal(t, "Show.Name.S01.1080p.WEB-DL-GRP", jobs[searchJob].ReleaseName)
		assert.Empty(t, jobs[feedJob].Query)
		assert.Empty(t, jobs[feedJob].ReleaseName)
	})
}
