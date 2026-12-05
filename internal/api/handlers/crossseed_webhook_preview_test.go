// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json/v2"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

type previewPackAnswer struct {
	CanCrossSeed   bool                 `json:"canCrossSeed"`
	Recommendation string               `json:"recommendation"`
	SeasonPack     *previewPackCoverage `json:"seasonPack"`
}

type previewPackCoverage struct {
	InstanceID      int     `json:"instanceId"`
	MatchedEpisodes int     `json:"matchedEpisodes"`
	TotalEpisodes   int     `json:"totalEpisodes"`
	Coverage        float64 `json:"coverage"`
	BelowThreshold  bool    `json:"belowThreshold"`
}

func (r *seasonPackEndpointRig) postWebhook(route, name string) (int, string) {
	r.t.Helper()
	resp := r.post("/api/cross-seed/webhook/"+route, mustJSON(r.t, webhookPackRequest{TorrentName: name}))
	return resp.Code, resp.Body.String()
}

func TestWebhookPreviewAnswersLikeTheCheckAndSavesNoRun(t *testing.T) {
	for _, tc := range []struct {
		name   string
		rig    seasonPackEndpointCase
		pack   string
		status int
		run    string
		reason string
	}{
		{name: "ready", rig: seasonPackEndpointCase{held: endpointEpisodes(4), total: 4}, status: http.StatusOK, run: "ready"},
		{name: "ready without threshold", rig: seasonPackEndpointCase{held: endpointEpisodes(2)}, status: http.StatusOK, run: "ready_no_threshold", reason: "no_episode_total"},
		{name: "below threshold", rig: seasonPackEndpointCase{held: endpointEpisodes(2), total: 4}, status: http.StatusNotFound, run: "skipped", reason: "below_threshold"},
		{name: "source filtered", rig: seasonPackEndpointCase{held: endpointEpisodes(4), total: 4, setup: func(r *seasonPackEndpointRig) {
			r.settings.WebhookSourceCategories = []string{"elsewhere"}
		}}, status: http.StatusNotFound, run: "skipped", reason: "source_filtered"},
		{name: "no eligible instance", rig: seasonPackEndpointCase{held: endpointEpisodes(4), total: 4, setup: func(r *seasonPackEndpointRig) {
			r.updateInstance(1, &models.InstanceUpdateParams{UseHardlinks: new(false)})
		}}, status: http.StatusNotFound},
		{name: "not a season pack", rig: seasonPackEndpointCase{held: endpointEpisodes(4), total: 4}, pack: endpointUnheld, status: http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newSeasonPackEndpointRig(t, &tc.rig, heldTitlesReady)
			pack := tc.pack
			if pack == "" {
				pack = endpointPack
			}

			previewStatus, previewBody := rig.postWebhook("preview", pack)
			require.Equal(t, tc.status, previewStatus, previewBody)
			require.Empty(t, rig.runs(), "a preview saves no run")

			checkStatus, checkBody := rig.postWebhook("check", pack)
			require.Equal(t, previewStatus, checkStatus)
			require.JSONEq(t, previewBody, checkBody)

			runs := rig.runs()
			if tc.run == "" {
				require.Empty(t, runs)
				return
			}
			require.Len(t, runs, 1)
			require.Equal(t, "check", runs[0].Phase)
			require.Equal(t, tc.run, runs[0].Status)
			require.Equal(t, tc.reason, runs[0].Reason)

			_, _ = rig.postWebhook("preview", pack)
			require.Len(t, rig.runs(), 1, "a preview after a check saves no run")
		})
	}
}

func TestWebhookCheckNamesTheBestInstanceOfASeasonPackBelowTheThreshold(t *testing.T) {
	for _, tc := range []struct {
		name   string
		held   int
		status int
		want   previewPackAnswer
	}{
		{name: "below", held: 5, status: http.StatusNotFound, want: previewPackAnswer{Recommendation: "skip",
			SeasonPack: &previewPackCoverage{InstanceID: 1, MatchedEpisodes: 5, TotalEpisodes: 8, Coverage: 5.0 / 8, BelowThreshold: true}}},
		{name: "at", held: 6, status: http.StatusOK, want: previewPackAnswer{CanCrossSeed: true, Recommendation: "download",
			SeasonPack: &previewPackCoverage{InstanceID: 1, MatchedEpisodes: 6, TotalEpisodes: 8, Coverage: 6.0 / 8}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newSeasonPackEndpointRig(t, &seasonPackEndpointCase{held: endpointEpisodes(tc.held), heldElsewhere: endpointEpisodes(3), total: 8}, heldTitlesReady)
			for _, route := range []string{"check", "preview"} {
				status, body := rig.postWebhook(route, endpointPack)
				require.Equal(t, tc.status, status, "%s: %s", route, body)
				var answer previewPackAnswer
				require.NoError(t, json.Unmarshal([]byte(body), &answer))
				require.Equal(t, tc.want, answer, route)
			}
		})
	}
}
