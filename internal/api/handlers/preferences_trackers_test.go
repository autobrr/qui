// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"cmp"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/api/ctxkeys"
	"github.com/autobrr/qui/internal/models"
)

const (
	prefTrackerPasskey = "made-up-key"
	prefTrackerLines   = "https://tracker.example.invalid/" + prefTrackerPasskey + "/announce\n\n" +
		"udp://<b>&tracker.example.invalid:1337/announce?passkey=" + prefTrackerPasskey + "\n" +
		"https://träcker.example.invalid/ü/" + prefTrackerPasskey + "/announce"
	prefTrackerListURL = "https://lists.example.invalid/" + prefTrackerPasskey + "/trackers.txt"
)

func newTrackerPreferencesRig(t *testing.T) (*fakePreferencesQbit, *preferencesRig) {
	t.Helper()
	fake := newFakePreferencesQbit(t, "5.2.4", "2.15.1", map[string]any{"libtorrent": "2.0.11.0", "platform": "linux"})
	fake.prefs["add_trackers"] = prefTrackerLines
	fake.prefs["add_trackers_url"] = prefTrackerListURL
	fake.prefs["add_trackers_url_list"] = prefTrackerLines
	fake.prefs["save_path"] = "/downloads/<Show> & é"
	return fake, newPreferencesRig(t, fake)
}

func (rig *preferencesRig) doAs(t *testing.T, key *models.APIKey, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	ctx := t.Context()
	if key != nil {
		ctx = context.WithValue(ctx, ctxkeys.APIKey, key)
	}
	recorder := httptest.NewRecorder()
	request := httptest.NewRequestWithContext(ctx, method, path, strings.NewReader(body))
	rig.router.ServeHTTP(recorder, request)
	return recorder
}

func preferenceKey(permissions ...models.Permission) *models.APIKey {
	return &models.APIKey{Permissions: permissions}
}

func fieldJSON(t *testing.T, body, key string) string {
	t.Helper()
	prefix := `{"key":"` + key + `"`
	_, rest, found := strings.Cut(body, prefix)
	require.True(t, found, key)
	field, _, found := strings.Cut(rest, "}")
	require.True(t, found, key)
	return prefix + field + "}"
}

func TestPreferenceTrackerLinesForEachReader(t *testing.T) {
	_, rig := newTrackerPreferencesRig(t)
	path := fmt.Sprintf("/api/instances/%d/preferences", rig.instanceID)
	readKey := preferenceKey(models.Permission{Area: models.AreaInstances, Level: models.LevelWrite}, models.Permission{Area: models.AreaTorrents, Level: models.LevelRead})
	writeKey := preferenceKey(models.Permission{Area: models.AreaInstances, Level: models.LevelRead}, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})

	const (
		hiddenLines = `"https://tracker.example.invalid\n\nudp://\u003cb\u003e\u0026tracker.example.invalid:1337\nhttps://träcker.example.invalid"`
		fullLines   = `"https://tracker.example.invalid/made-up-key/announce\n\nudp://\u003cb\u003e\u0026tracker.example.invalid:1337/announce?passkey=made-up-key\nhttps://träcker.example.invalid/ü/made-up-key/announce"`
		savePath    = `{"key":"save_path","value":"/downloads/\u003cShow\u003e \u0026 é","tab":"downloads","section":"savingManagement","control":"path","optionSource":"pathAutocomplete"}`
	)
	fields := func(lines, listURL string) map[string]string {
		return map[string]string{
			"add_trackers":          `{"key":"add_trackers","value":` + lines + `,"tab":"bittorrent","section":"autoAddTrackers","control":"list","dependsOn":"add_trackers_enabled"}`,
			"add_trackers_url":      `{"key":"add_trackers_url","value":"` + listURL + `","tab":"bittorrent","section":"autoAddTrackersFromUrl","control":"text","dependsOn":"add_trackers_from_url_enabled"}`,
			"add_trackers_url_list": `{"key":"add_trackers_url_list","value":` + lines + `,"tab":"bittorrent","section":"autoAddTrackersFromUrl","control":"list","readOnly":true,"reason":"qBittorrent fetches the list from the URL"}`,
			"save_path":             savePath,
		}
	}
	hidden := fields(hiddenLines, "https://lists.example.invalid")
	full := fields(fullLines, "https://lists.example.invalid/made-up-key/trackers.txt")

	for _, tc := range []struct {
		name string
		key  *models.APIKey
		want map[string]string
	}{
		{name: "a key without Torrents: write gets the scheme and host of each line", key: readKey, want: hidden},
		{name: "a key with Torrents: write gets the full lines", key: writeKey, want: full},
		{name: "a session gets the full lines", want: full},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := rig.doAs(t, tc.key, http.MethodGet, path, "")
			require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
			for key, want := range tc.want {
				require.Equal(t, want, fieldJSON(t, recorder.Body.String(), key))
			}
		})
	}
}

func TestPreferencePatchOfTrackerLinesNeedsTorrentsWrite(t *testing.T) {
	instancesWrite := preferenceKey(models.Permission{Area: models.AreaInstances, Level: models.LevelWrite}, models.Permission{Area: models.AreaTorrents, Level: models.LevelRead})
	for _, tc := range []struct {
		name, body string
		instance   string
	}{
		{name: "add_trackers", body: `{"add_trackers": "https://new.example.invalid/announce"}`},
		{name: "add_trackers_url", body: `{"add_trackers_url": "https://new.example.invalid/list.txt"}`},
		{name: "beside another key", body: `{"dl_limit": 2048, "add_trackers": "https://tracker.example.invalid"}`},
		{name: "before the values are checked", body: `{"add_trackers": 5, "no_such_key": true}`},
		{name: "before the instance is read", body: `{"add_trackers_url": "https://new.example.invalid/list.txt"}`, instance: "999"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fake, rig := newTrackerPreferencesRig(t)
			instance := cmp.Or(tc.instance, strconv.Itoa(rig.instanceID))

			recorder := rig.doAs(t, instancesWrite, http.MethodPatch, "/api/instances/"+instance+"/preferences", tc.body)

			require.Equal(t, http.StatusForbidden, recorder.Code)
			require.Equal(t, "API key needs Torrents: write\n", recorder.Body.String())
			require.Empty(t, fake.recordedSets())
			view := rig.doAs(t, nil, http.MethodGet, fmt.Sprintf("/api/instances/%d/preferences", rig.instanceID), "")
			require.Equal(t, http.StatusOK, view.Code, view.Body.String())
			require.Contains(t, fieldJSON(t, view.Body.String(), "add_trackers"), "/made-up-key/announce")
			require.Contains(t, fieldJSON(t, view.Body.String(), "add_trackers_url"), "/made-up-key/trackers.txt")
		})
	}

	t.Run("a patch without the tracker lines saves", func(t *testing.T) {
		fake, rig := newTrackerPreferencesRig(t)
		recorder := rig.doAs(t, instancesWrite, http.MethodPatch, fmt.Sprintf("/api/instances/%d/preferences", rig.instanceID), `{"dl_limit": 2048}`)
		require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
		require.Equal(t, []map[string]any{{"dl_limit": float64(2048)}}, fake.recordedSets())
		require.NotContains(t, recorder.Body.String(), prefTrackerPasskey)
	})

	t.Run("a key with Torrents: write saves the tracker lines", func(t *testing.T) {
		fake, rig := newTrackerPreferencesRig(t)
		key := preferenceKey(models.Permission{Area: models.AreaInstances, Level: models.LevelWrite}, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})
		recorder := rig.doAs(t, key, http.MethodPatch, fmt.Sprintf("/api/instances/%d/preferences", rig.instanceID), `{"add_trackers": "https://new.example.invalid/new-key/announce"}`)
		require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
		require.Equal(t, []map[string]any{{"add_trackers": "https://new.example.invalid/new-key/announce"}}, fake.recordedSets())
	})
}
