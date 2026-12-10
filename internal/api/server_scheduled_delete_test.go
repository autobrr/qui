// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"io"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/scheduleddelete"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

const (
	scheduleHashA = "5ced0000000000000000000000000000000000a1"
	scheduleHashB = "5ced0000000000000000000000000000000000b2"
	scheduleHashC = "5ced0000000000000000000000000000000000c3"
)

type scheduleRig struct {
	*permissionRig
	first, second int
}

func newScheduleRig(t *testing.T, features ...experimental.Feature) *scheduleRig {
	t.Helper()
	names := make([]string, 0, 2+len(features))
	names = append(names, string(experimental.ProblemReports), string(experimental.SearchStream))
	for _, feature := range features {
		names = append(names, string(feature))
	}
	rig := &scheduleRig{permissionRig: newPermissionRig(t, func(deps *Dependencies) { deps.Experimental = experimental.New(names) })}
	if slices.Contains(features, experimental.ScheduledDelete) {
		rig.deps.SyncManager.SetScheduledDeletes(rig.deps.ScheduledDeletes)
	}
	instance := func(name string, torrents ...qbtstub.Torrent) int {
		stub := qbtstub.New(t, t.TempDir())
		for _, torrent := range torrents {
			stub.Add(torrent)
		}
		created, err := rig.deps.InstanceStore.Create(t.Context(), name, stub.URL, "admin", "secret", nil, nil, false, nil)
		require.NoError(t, err)
		_, err = rig.deps.SyncManager.GetAllTorrentRefs(t.Context(), created.ID)
		require.NoError(t, err)
		return created.ID
	}
	rig.first = instance("first",
		qbtstub.Torrent{Hash: scheduleHashA, Name: "Quiet.Harbor.2024.1080p.WEB-DL-GRP", AddedOn: 1_700_000_100},
		qbtstub.Torrent{Hash: scheduleHashB, Name: "Amber.Fields.2023.2160p.WEB-DL-GRP", AddedOn: 1_700_000_200})
	rig.second = instance("second",
		qbtstub.Torrent{Hash: scheduleHashC, Name: "Still.Water.2022.1080p.BluRay-GRP", AddedOn: 1_700_000_300})
	return rig
}

func (rig *scheduleRig) bulk(t *testing.T, instanceID int, key string, cookie *http.Cookie, body map[string]any) (int, string) {
	t.Helper()
	encoded, err := json.Marshal(body)
	require.NoError(t, err)
	return rig.sendBody(t, http.MethodPost, "/api/instances/"+strconv.Itoa(instanceID)+"/torrents/bulk-action", key, cookie, string(encoded))
}

func (rig *scheduleRig) schedule(instanceID int, hash string) (scheduleddelete.Schedule, bool) {
	return rig.deps.ScheduledDeletes.Lookup(instanceID, hash)
}

func TestScheduledDeleteActionsAnswerAsAnUnknownActionWhileTheFeatureIsOff(t *testing.T) {
	rig := newScheduleRig(t)
	cookie := rig.sessionCookie(t)
	wantStatus, wantBody := rig.bulk(t, rig.first, "", cookie, map[string]any{"action": "noSuchAction", "hashes": []string{scheduleHashA}})
	require.Equal(t, http.StatusBadRequest, wantStatus)

	for _, action := range []string{"scheduleDelete", "cancelScheduledDelete"} {
		status, body := rig.bulk(t, rig.first, "", cookie, map[string]any{"action": action, "hashes": []string{scheduleHashA}, "seedingTimeSeconds": 60})
		require.Equal(t, wantStatus, status, action)
		require.Equal(t, wantBody, body, action)
	}
	_, scheduled := rig.schedule(rig.first, scheduleHashA)
	require.False(t, scheduled)
}

func TestScheduleDeleteSavesTheSelectionAndCancelRemovesIt(t *testing.T) {
	rig := newScheduleRig(t, experimental.ScheduledDelete)
	cookie := rig.sessionCookie(t)

	status, body := rig.bulk(t, rig.first, "", cookie, map[string]any{"action": "scheduleDelete", "hashes": []string{scheduleHashA}, "seedingTimeSeconds": 3600})
	require.Equal(t, http.StatusOK, status, body)
	first, ok := rig.schedule(rig.first, scheduleHashA)
	require.True(t, ok)
	require.Equal(t, int64(1_700_000_100), first.AddedOn)
	_, scheduled := rig.schedule(rig.first, scheduleHashB)
	require.False(t, scheduled, "a torrent outside the selection gets no schedule")

	status, body = rig.bulk(t, 0, "", cookie, map[string]any{"action": "scheduleDelete", "selectAll": true, "ratio": 2, "deleteFiles": true, "blockCrossSeeds": true})
	require.Equal(t, http.StatusOK, status, body)
	want, err := scheduleddelete.NewTerms(nil, new(2.0), true, true)
	require.NoError(t, err)
	for _, target := range []struct {
		instanceID int
		hash       string
	}{{rig.first, scheduleHashA}, {rig.first, scheduleHashB}, {rig.second, scheduleHashC}} {
		schedule, ok := rig.schedule(target.instanceID, target.hash)
		require.True(t, ok, target.hash)
		require.Equal(t, want, schedule.Terms, "Select all over every instance schedules each torrent and replaces the terms")
	}

	status, body = rig.bulk(t, 0, "", cookie, map[string]any{"action": "cancelScheduledDelete", "targets": []map[string]any{
		{"instanceId": rig.first, "hash": scheduleHashA}, {"instanceId": rig.second, "hash": scheduleHashC},
	}})
	require.Equal(t, http.StatusOK, status, body)
	_, scheduled = rig.schedule(rig.first, scheduleHashA)
	require.False(t, scheduled)
	_, scheduled = rig.schedule(rig.second, scheduleHashC)
	require.False(t, scheduled)
	_, scheduled = rig.schedule(rig.first, scheduleHashB)
	require.True(t, scheduled, "a cancel leaves the torrents outside its selection")

	status, body = rig.bulk(t, rig.first, "", cookie, map[string]any{"action": "cancelScheduledDelete", "hashes": []string{scheduleHashA, scheduleHashB}})
	require.Equal(t, http.StatusOK, status, body, "a torrent with no schedule is skipped")
	require.Empty(t, rig.deps.ScheduledDeletes.List(rig.first))
}

func TestScheduleDeleteRefusesTermsWithoutAPositiveSeedingTimeOrRatio(t *testing.T) {
	rig := newScheduleRig(t, experimental.ScheduledDelete)
	cookie := rig.sessionCookie(t)
	for name, terms := range map[string]map[string]any{
		"neither":           {},
		"zero seeding time": {"seedingTimeSeconds": 0},
		"zero ratio":        {"ratio": 0, "seedingTimeSeconds": 60},
	} {
		t.Run(name, func(t *testing.T) {
			body := map[string]any{"action": "scheduleDelete", "hashes": []string{scheduleHashA}}
			maps.Copy(body, terms)
			status, answer := rig.bulk(t, rig.first, "", cookie, body)
			require.Equal(t, http.StatusBadRequest, status, answer)
			require.Empty(t, rig.deps.ScheduledDeletes.List(rig.first))
		})
	}
}

func TestScheduledDeleteActionsNeedTorrentsWriteOnTheInstance(t *testing.T) {
	rig := newScheduleRig(t, experimental.ScheduledDelete)
	write := []models.Permission{{Area: models.AreaTorrents, Level: models.LevelWrite}}
	tests := map[string]struct {
		key    string
		cookie *http.Cookie
		want   int
	}{
		"key with Torrents write":           {rig.key(t, write...), nil, http.StatusOK},
		"key with Torrents read":            {rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelRead}), nil, http.StatusForbidden},
		"key limited to the other instance": {newUsedAPIKey(t, rig.authDB, "script", write, []int{rig.second}), nil, http.StatusForbidden},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			for _, action := range []string{"scheduleDelete", "cancelScheduledDelete"} {
				status, body := rig.bulk(t, rig.first, tt.key, tt.cookie, map[string]any{"action": action, "hashes": []string{scheduleHashA}, "seedingTimeSeconds": 60})
				require.Equal(t, tt.want, status, "%s: %s", action, body)
			}
		})
	}
}

func instanceList(instanceID int) string {
	return "/api/instances/" + strconv.Itoa(instanceID) + "/torrents"
}

const allInstancesList = "/api/torrents/cross-instance"

func (rig *scheduleRig) listedSchedules(t *testing.T, cookie *http.Cookie, path string) map[string]any {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, rig.url+path, nil)
	require.NoError(t, err)
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.AddCookie(cookie)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, resp.StatusCode, string(body))
	var list struct {
		Torrents      []map[string]any `json:"torrents"`
		CrossInstance []map[string]any `json:"cross_instance_torrents"`
	}
	require.NoError(t, json.Unmarshal(body, &list))
	rows := slices.Concat(list.Torrents, list.CrossInstance)
	require.NotEmpty(t, rows)
	listed := make(map[string]any)
	for _, row := range rows {
		if schedule, ok := row["scheduled_delete"]; ok {
			listed[row["hash"].(string)] = schedule
		}
	}
	return listed
}

func TestTorrentRowsCarryTheirScheduledDelete(t *testing.T) {
	rig := newScheduleRig(t, experimental.ScheduledDelete)
	cookie := rig.sessionCookie(t)
	require.Empty(t, rig.listedSchedules(t, cookie, instanceList(rig.first)), "a row with no schedule has no scheduled_delete field")

	status, body := rig.bulk(t, rig.first, "", cookie, map[string]any{"action": "scheduleDelete", "hashes": []string{scheduleHashA}, "seedingTimeSeconds": 3600, "deleteFiles": true})
	require.Equal(t, http.StatusOK, status, body)
	status, body = rig.bulk(t, rig.second, "", cookie, map[string]any{"action": "scheduleDelete", "hashes": []string{scheduleHashC}, "ratio": 1.5})
	require.Equal(t, http.StatusOK, status, body)

	want := map[string]any{
		scheduleHashA: map[string]any{"seeding_time_seconds": 3600.0, "delete_files": true},
	}
	require.Equal(t, want, rig.listedSchedules(t, cookie, instanceList(rig.first)))
	want[scheduleHashC] = map[string]any{"ratio": 1.5, "delete_files": false}
	require.Equal(t, want, rig.listedSchedules(t, cookie, allInstancesList), "the view of all instances carries the schedule of each instance")

	status, body = rig.bulk(t, rig.first, "", cookie, map[string]any{"action": "cancelScheduledDelete", "hashes": []string{scheduleHashA}})
	require.Equal(t, http.StatusOK, status, body)
	require.Empty(t, rig.listedSchedules(t, cookie, instanceList(rig.first)))
}

func TestTorrentRowsCarryNoScheduledDeleteWhileTheFeatureIsOff(t *testing.T) {
	rig := newScheduleRig(t)
	cookie := rig.sessionCookie(t)
	require.NoError(t, rig.deps.ScheduledDeletes.Schedule(t.Context(), rig.first, []scheduleddelete.Torrent{{Hash: scheduleHashA, AddedOn: 1_700_000_100}}, mustTerms(t)))

	require.Empty(t, rig.listedSchedules(t, cookie, instanceList(rig.first)))
	require.Empty(t, rig.listedSchedules(t, cookie, allInstancesList))
}

func mustTerms(t *testing.T) scheduleddelete.Terms {
	t.Helper()
	terms, err := scheduleddelete.NewTerms(new(int64(60)), nil, false, false)
	require.NoError(t, err)
	return terms
}

type statusListing struct {
	hashes []string
	counts map[string]int
}

func (rig *scheduleRig) listStatus(t *testing.T, cookie *http.Cookie, path, status string) statusListing {
	t.Helper()
	filters, err := json.Marshal(map[string]any{"status": []string{status}})
	require.NoError(t, err)
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, rig.url+path+"?filters="+url.QueryEscape(string(filters)), nil)
	require.NoError(t, err)
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.AddCookie(cookie)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.Equal(t, http.StatusOK, resp.StatusCode, string(body))
	var list struct {
		Torrents      []map[string]any `json:"torrents"`
		CrossInstance []map[string]any `json:"cross_instance_torrents"`
		Counts        struct {
			Status map[string]int `json:"status"`
		} `json:"counts"`
	}
	require.NoError(t, json.Unmarshal(body, &list))
	listing := statusListing{hashes: []string{}, counts: list.Counts.Status}
	for _, row := range slices.Concat(list.Torrents, list.CrossInstance) {
		listing.hashes = append(listing.hashes, row["hash"].(string))
	}
	slices.Sort(listing.hashes)
	return listing
}

func TestScheduledDeleteStatusListsAndCountsTheScheduledTorrents(t *testing.T) {
	rig := newScheduleRig(t, experimental.ScheduledDelete)
	cookie := rig.sessionCookie(t)

	listing := rig.listStatus(t, cookie, instanceList(rig.first), "scheduled_delete")
	require.Empty(t, listing.hashes)
	require.Equal(t, 0, listing.counts["scheduled_delete"])

	status, body := rig.bulk(t, rig.first, "", cookie, map[string]any{"action": "scheduleDelete", "hashes": []string{scheduleHashA}, "seedingTimeSeconds": 3600})
	require.Equal(t, http.StatusOK, status, body)
	status, body = rig.bulk(t, rig.second, "", cookie, map[string]any{"action": "scheduleDelete", "hashes": []string{scheduleHashC}, "ratio": 1.5})
	require.Equal(t, http.StatusOK, status, body)

	listing = rig.listStatus(t, cookie, instanceList(rig.first), "scheduled_delete")
	require.Equal(t, []string{scheduleHashA}, listing.hashes)
	require.Equal(t, 1, listing.counts["scheduled_delete"], "the count follows a schedule without a reload")
	require.Equal(t, 2, listing.counts["all"])

	listing = rig.listStatus(t, cookie, allInstancesList, "scheduled_delete")
	require.Equal(t, []string{scheduleHashA, scheduleHashC}, listing.hashes, "the view of all instances lists the scheduled torrents of each instance")
	require.Equal(t, 2, listing.counts["scheduled_delete"])

	status, body = rig.bulk(t, rig.first, "", cookie, map[string]any{"action": "cancelScheduledDelete", "hashes": []string{scheduleHashA}})
	require.Equal(t, http.StatusOK, status, body)
	listing = rig.listStatus(t, cookie, instanceList(rig.first), "scheduled_delete")
	require.Empty(t, listing.hashes)
	require.Equal(t, 0, listing.counts["scheduled_delete"], "the count follows a cancel without a reload")
}

func TestScheduledDeleteStatusIsNotCountedWhileTheFeatureIsOff(t *testing.T) {
	rig := newScheduleRig(t)
	cookie := rig.sessionCookie(t)
	require.NoError(t, rig.deps.ScheduledDeletes.Schedule(t.Context(), rig.first, []scheduleddelete.Torrent{{Hash: scheduleHashA, AddedOn: 1_700_000_100}}, mustTerms(t)))

	for _, path := range []string{instanceList(rig.first), allInstancesList} {
		listing := rig.listStatus(t, cookie, path, "scheduled_delete")
		require.Empty(t, listing.hashes, path)
		require.NotEmpty(t, listing.counts, path)
		require.NotContains(t, listing.counts, "scheduled_delete", path)
	}
}
