// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/arr"
)

func TestSeasonPackRunNamesTheEpisodesThatTheSourceFiltersExclude(t *testing.T) {
	episodes := packTorrents('1', packShowEpisode, 1, 2, 3, 4)
	for i := range episodes {
		episodes[i].Tags = "episodes"
	}
	rig := newPackRig(t, t.TempDir(), serveHeldLibrary(t, episodes, nil))
	held := rig.held()
	requireCaughtUp(t, held.Service)

	const excludedMessage = "4 matching episodes excluded by source filters in Cross-Seed > Webhook"
	withTotal := &arr.SeasonEpisodeTotalResult{TotalEpisodes: 4}
	for _, tt := range []struct {
		name             string
		pack             string
		total            *arr.SeasonEpisodeTotalResult
		excludeTags      []string
		wantReason       string
		wantMessage      string
		thresholdSkipped bool
	}{
		{name: "with an episode total", pack: packShow, total: withTotal, excludeTags: []string{"episodes"}, wantReason: "source_filtered", wantMessage: excludedMessage},
		{name: "without an episode total", pack: packShow, excludeTags: []string{"episodes"}, wantReason: "source_filtered", wantMessage: excludedMessage, thresholdSkipped: true},
		{name: "no match that the filter excludes", pack: "Amber.Quay.S01.1080p.WEB.x264-OTHER", total: withTotal, excludeTags: []string{"other"}, wantReason: "no_matches", wantMessage: "no matching episodes found on any instance"},
		{name: "filter that excludes no episode", pack: packShow, total: withTotal, excludeTags: []string{"other"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			rig.settings.WebhookSourceExcludeTags = tt.excludeTags
			held.sonarr.seasonResult = tt.total

			got := held.check(t, tt.pack, "")
			runs := held.takeRuns()

			require.Len(t, runs, 1)
			if tt.wantReason == "" {
				require.True(t, got.Ready)
				return
			}
			require.Equal(t, &SeasonPackCheckResponse{Reason: "no_matches", Message: "no matching episodes found on any instance", ThresholdSkipped: tt.thresholdSkipped}, got)
			require.Equal(t, "skipped", runs[0].Status)
			require.Equal(t, tt.wantReason, runs[0].Reason)
			require.Equal(t, tt.wantMessage, runs[0].Message)
		})
	}
}
