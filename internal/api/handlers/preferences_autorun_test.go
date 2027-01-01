// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestPreferencePatchOfAutorunProgramIsBrowserOnly(t *testing.T) {
	key := preferenceKey(models.Permission{Area: models.AreaInstances, Level: models.LevelWrite}, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}, models.Permission{Area: models.AreaExternalPrograms, Level: models.LevelRun})
	for _, body := range []string{
		`{"autorun_enabled": true}`,
		`{"dl_limit": 2048, "autorun_program": "/bin/true"}`,
		`{"autorun_on_torrent_added_enabled": true}`,
		`{"autorun_on_torrent_added_program": "/bin/true"}`,
	} {
		t.Run(body, func(t *testing.T) {
			fake, rig := newTrackerPreferencesRig(t)
			path := fmt.Sprintf("/api/instances/%d/preferences", rig.instanceID)

			recorder := rig.doAs(t, key, http.MethodPatch, path, body)
			require.Equal(t, http.StatusForbidden, recorder.Code)
			require.Equal(t, "API key not allowed; use the web UI\n", recorder.Body.String())
			require.Empty(t, fake.recordedSets())

			recorder = rig.doAs(t, nil, http.MethodPatch, path, body)
			require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
			require.Len(t, fake.recordedSets(), 1)
		})
	}
}
