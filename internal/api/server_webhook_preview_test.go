// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestWebhookPreviewTakesAReadKeyAndTheCheckARunKey(t *testing.T) {
	rig := newPermissionRig(t)
	crossSeed := func(level models.PermissionLevel) string {
		return rig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: level})
	}
	readKey, runKey := crossSeed(models.LevelRead), crossSeed(models.LevelRun)
	const (
		preview = "/api/cross-seed/webhook/preview"
		check   = "/api/cross-seed/webhook/check"
		request = `{"torrentName":"Harbor.Signal.S01.1080p.WEB-DL.H.264-LUMA"}`
	)

	for _, tc := range []struct {
		name, path, key, refusal string
	}{
		{"a read key reaches the preview", preview, readKey, ""},
		{"a read key gets no check", check, readKey, "API key needs Cross-seed: run\n"},
		{"a run key reaches the check", check, runKey, ""},
		{"a run key gets no preview", preview, runKey, "API key needs Cross-seed: read\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			status, body := rig.sendBody(t, http.MethodPost, tc.path, tc.key, nil, request)
			if tc.refusal != "" {
				require.Equal(t, http.StatusForbidden, status)
				require.Equal(t, tc.refusal, body)
				return
			}
			require.NotEqual(t, http.StatusForbidden, status, body)
			require.False(t, strings.HasPrefix(body, needsPermissionPrefix), body)
		})
	}
}
