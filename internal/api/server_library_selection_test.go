// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

const (
	librarySettingsPath = "/api/cross-seed/search/settings"
	libraryStartPath    = "/api/cross-seed/search/run"
	libraryStatusPath   = "/api/cross-seed/search/status"
	opsPick             = `"gazelleSites":["orpheus.network"],"torznabMode":"off"`
)

type librarySelectionRig struct {
	*crossSeedRunsRig
	t   *testing.T
	key string
}

func newLibrarySelectionRig(t *testing.T) *librarySelectionRig {
	t.Helper()
	rig := newCrossSeedRunsRig(t)
	store, err := models.NewCrossSeedStore(rig.authDB, make([]byte, 32))
	require.NoError(t, err)
	_, err = store.UpsertSettings(t.Context(), &models.CrossSeedAutomationSettings{GazelleEnabled: true, OrpheusAPIKey: "ops-key"})
	require.NoError(t, err)
	rig.serveCrossSeed(t)
	return &librarySelectionRig{crossSeedRunsRig: rig, t: t, key: rig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: models.LevelWrite})}
}

func (r *librarySelectionRig) connect(name, category string) int {
	r.t.Helper()
	savePath := r.t.TempDir()
	stub := qbtstub.New(r.t, savePath)
	done := time.Now().Add(-time.Hour).Unix()
	stub.Add(qbtstub.Torrent{
		Hash: fmt.Sprintf("%040x", len(name)), Name: name + " - Lantern (2024) [FLAC]", Files: []string{"01.flac"}, Sizes: []int64{1000},
		SavePath: savePath, Category: category, AddedOn: done, CompletionOn: done,
	})
	instance, err := r.deps.InstanceStore.Create(r.t.Context(), name, stub.URL, "user", "pass", nil, nil, false, nil)
	require.NoError(r.t, err)
	return instance.ID
}

func (r *librarySelectionRig) call(method, path, body string, want int) string {
	r.t.Helper()
	status, answer := r.sendBody(r.t, method, path, r.key, nil, body)
	require.Equal(r.t, want, status, "%s %s: %s", method, body, answer)
	return answer
}

func (r *librarySelectionRig) requireSelection(answer string, instanceID *int, instanceIDs ...int) {
	r.t.Helper()
	var got struct {
		InstanceID  *int  `json:"instanceId"`
		InstanceIDs []int `json:"instanceIds"`
	}
	require.NoError(r.t, json.Unmarshal([]byte(answer), &got))
	require.Equal(r.t, instanceID, got.InstanceID)
	require.Equal(r.t, instanceIDs, got.InstanceIDs)
}

func (r *librarySelectionRig) settingsWithoutUpdateTime() map[string]any {
	r.t.Helper()
	var settings map[string]any
	require.NoError(r.t, json.Unmarshal([]byte(r.call(http.MethodGet, librarySettingsPath, "", http.StatusOK)), &settings))
	require.Contains(r.t, settings, "updatedAt")
	delete(settings, "updatedAt")
	return settings
}

func TestLibrarySettingsRouteSavesTheInstanceSelection(t *testing.T) {
	r := newLibrarySelectionRig(t)
	require.Equal(t, 2, r.connect("TV", "tv"))
	r.requireSelection(r.call(http.MethodGet, librarySettingsPath, "", http.StatusOK), nil, []int{}...)
	require.Contains(t, r.call(http.MethodPatch, librarySettingsPath, `{"scheduleEnabled":true}`, http.StatusBadRequest), "at least one instance")

	r.requireSelection(r.call(http.MethodPatch, librarySettingsPath, `{"instanceId":1,"categories":["tv"]}`, http.StatusOK), new(1), 1)
	answer := r.call(http.MethodPatch, librarySettingsPath, `{"instanceIds":[2,1],"scheduleEnabled":true}`, http.StatusOK)
	r.requireSelection(answer, nil, 1, 2)
	require.Contains(t, answer, `"categories":["tv"]`, "an omitted field stays")
	r.requireSelection(r.call(http.MethodPatch, librarySettingsPath, answer, http.StatusOK), nil, 1, 2)
	r.requireSelection(r.call(http.MethodPatch, librarySettingsPath, `{"instanceId":null,"cooldownMinutes":900}`, http.StatusOK), nil, 1, 2)
	for body, message := range map[string]string{
		`{"instanceIds":[1,99]}`:             "instance 99 not found",
		`{"instanceId":2,"instanceIds":[1]}`: "select different instances",
		`{"instanceId":99}`:                  "not found",
		`{"instanceIds":"1"}`:                "Invalid request body",
	} {
		require.Contains(t, r.call(http.MethodPatch, librarySettingsPath, body, http.StatusBadRequest), message)
	}
	r.requireSelection(r.call(http.MethodGet, librarySettingsPath, "", http.StatusOK), nil, 1, 2)
	r.requireSelection(r.call(http.MethodPatch, librarySettingsPath, `{"instanceIds":[]}`, http.StatusOK), nil, []int{}...)
}

func TestLibraryRunRoutesSearchEachSelectedInstance(t *testing.T) {
	r := newLibrarySelectionRig(t)
	const down = 1
	movies, shows := r.connect("Movies", "movies"), r.connect("Shows", "tv")
	r.call(http.MethodPatch, librarySettingsPath, fmt.Sprintf(`{"instanceIds":[%d],"cooldownMinutes":900}`, shows), http.StatusOK)
	saved := r.settingsWithoutUpdateTime()
	for body, message := range map[string]string{
		`{"instanceIds":[],` + opsPick + `}`:                 "at least one instance",
		`{` + opsPick + `}`:                                  "instanceId must be a positive integer",
		`{"instanceIds":[2,99],` + opsPick + `}`:             "instance 99 not found",
		`{"instanceId":2,"instanceIds":[3],` + opsPick + `}`: "select different instances",
	} {
		require.Contains(t, r.call(http.MethodPost, libraryStartPath, body, http.StatusBadRequest), message)
	}

	started := r.call(http.MethodPost, libraryStartPath, fmt.Sprintf(`{"instanceIds":[%d,%d,%d],"categories":["movies"],"seededSearchTags":["trial"],"skipAutoResumeSeededSearch":true,%s}`, down, movies, shows, opsPick), http.StatusAccepted)
	r.requireSelection(started, nil, down, movies, shows)
	var run struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
	}
	require.NoError(t, json.Unmarshal([]byte(started), &run))
	var list libraryListBody
	r.events.waitRunEnd(t)
	require.Contains(t, r.call(http.MethodGet, libraryStatusPath, "", http.StatusOK), `"running":false`)
	answer := r.call(http.MethodGet, "/api/cross-seed/search/runs?limit=1", "", http.StatusOK)
	require.NoError(t, json.Unmarshal([]byte(answer), &list))
	require.Equal(t, run.ID, list.Runs[0].ID)
	states := map[string]models.SearchSourceState{}
	totals := map[string]int{}
	for _, source := range list.Runs[0].Sources {
		states[source.InstanceName], totals[source.InstanceName] = source.State, source.TotalTorrents
	}
	require.Equal(t, map[string]models.SearchSourceState{"library": models.SearchSourceUnavailable, "Movies": models.SearchSourceCompleted, "Shows": models.SearchSourceNoMatches}, states)
	require.Equal(t, map[string]int{"library": 0, "Movies": 1, "Shows": 0}, totals)
	for _, source := range list.Runs[0].Sources {
		var history libraryListBody
		require.NoError(t, json.Unmarshal([]byte(r.call(http.MethodGet, fmt.Sprintf("/api/cross-seed/search/runs?limit=1&instanceId=%d", source.InstanceID), "", http.StatusOK)), &history))
		require.Equal(t, run.ID, history.Runs[0].ID, "the run is in the history of each instance")
	}
	var page runhistory.Page
	require.NoError(t, json.Unmarshal([]byte(r.call(http.MethodGet, fmt.Sprintf("/api/cross-seed/search/runs/%d/results?instanceId=%d", run.ID, movies), "", http.StatusOK)), &page))
	require.Equal(t, 1, page.Total)
	require.Equal(t, saved, r.settingsWithoutUpdateTime(), "a manual start leaves the saved settings alone")
}

func TestLibraryRoutesTakeTheInstanceOfAnOlderScript(t *testing.T) {
	r := newLibrarySelectionRig(t)
	id := r.connect("TV", "tv")
	r.requireSelection(r.call(http.MethodPatch, librarySettingsPath, fmt.Sprintf(`{"instanceId":%d}`, id), http.StatusOK), &id, id)
	r.requireSelection(r.call(http.MethodPost, libraryStartPath, fmt.Sprintf(`{"instanceId":%d,"categories":["other"],%s}`, id, opsPick), http.StatusAccepted), &id, id)
	r.events.waitRunEnd(t)
	var history libraryListBody
	require.NoError(t, json.Unmarshal([]byte(r.call(http.MethodGet, fmt.Sprintf("/api/cross-seed/search/runs?instanceId=%d", id), "", http.StatusOK)), &history))
	require.Len(t, history.Runs, 1)
	require.Equal(t, id, history.Runs[0].InstanceID)
	require.Empty(t, history.Runs[0].Sources)
}

func TestLibrarySelectionRoutesNeedCrossSeedWriteOverEachInstance(t *testing.T) {
	r := newLibrarySelectionRig(t)
	read := r.crossSeedRunsRig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: models.LevelRead})
	limited := newUsedAPIKey(t, r.authDB, "limited", models.AllPermissions(), []int{1})
	for method, path := range map[string]string{http.MethodPatch: librarySettingsPath, http.MethodPost: libraryStartPath} {
		for _, key := range []string{read, limited} {
			status, answer := r.sendBody(t, method, path, key, nil, `{"instanceIds":[1]}`)
			require.Equal(t, http.StatusForbidden, status, answer)
		}
	}
	r.requireSelection(r.call(http.MethodGet, librarySettingsPath, "", http.StatusOK), nil, []int{}...)
}

func TestLibraryStartNeedsCrossSeedWriteToSetAutoResume(t *testing.T) {
	r := newLibrarySelectionRig(t)
	id := r.connect("TV", "tv")
	runKey := r.crossSeedRunsRig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: models.LevelRun})
	runsKept := func() int {
		t.Helper()
		var list libraryListBody
		require.NoError(t, json.Unmarshal([]byte(r.call(http.MethodGet, fmt.Sprintf("/api/cross-seed/search/runs?limit=1&instanceId=%d", id), "", http.StatusOK)), &list))
		return list.FilterCounts.All
	}
	for _, tc := range []struct {
		name, key string
		cookie    *http.Cookie
		field     string
		refused   bool
	}{
		{name: "run key, stay paused", key: runKey, field: `"skipAutoResumeSeededSearch":true,`, refused: true},
		{name: "run key, resume", key: runKey, field: `"skipAutoResumeSeededSearch":false,`, refused: true},
		{name: "run key, saved choice", key: runKey},
		{name: "write key, stay paused", key: r.key, field: `"skipAutoResumeSeededSearch":true,`},
		{name: "write key, resume", key: r.key, field: `"skipAutoResumeSeededSearch":false,`},
		{name: "browser session, stay paused", cookie: r.sessionCookie(t), field: `"skipAutoResumeSeededSearch":true,`},
		{name: "browser session, resume", cookie: r.sessionCookie(t), field: `"skipAutoResumeSeededSearch":false,`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := runsKept()
			status, answer := r.sendBody(t, http.MethodPost, libraryStartPath, tc.key, tc.cookie, fmt.Sprintf(`{"instanceIds":[%d],"categories":["other"],%s%s}`, id, tc.field, opsPick))
			started := 0
			if status == http.StatusAccepted {
				r.events.waitRunEnd(t)
				started = 1
			}
			require.Equal(t, before+started, runsKept())
			if tc.refused {
				require.Equal(t, http.StatusForbidden, status, answer)
				require.Equal(t, "API key needs Cross-seed: write\n", answer)
				return
			}
			require.Equal(t, http.StatusAccepted, status, answer)
		})
	}
}
