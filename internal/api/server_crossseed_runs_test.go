// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"context"
	"encoding/json/v2"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/externalprograms"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil"
)

type crossSeedRunsRig struct {
	*permissionRig
	runID        int64
	libraryRunID int64
}

func newCrossSeedRunsRig(t *testing.T) *crossSeedRunsRig {
	t.Helper()
	rig := newPermissionRig(t)
	ctx := t.Context()
	store, err := models.NewCrossSeedStore(rig.authDB, make([]byte, 32))
	require.NoError(t, err)
	run, err := store.CreateRun(ctx, &models.CrossSeedRun{TriggeredBy: "scheduler", Mode: models.CrossSeedRunModeAuto, Status: models.CrossSeedRunStatusRunning, StartedAt: time.Now().UTC()})
	require.NoError(t, err)

	recorder := runhistory.New(rig.authDB, nil).Record(runhistory.RSS, run.ID)
	results := make([]runhistory.Result, 0, 130)
	for i := range 128 {
		results = append(results, runhistory.Result{Reason: runresult.NoMatch, ReleaseTitle: "Lantern.Coast.S02E" + strconv.Itoa(i) + ".1080p.WEB-DL-NOVA", IndexerName: "Indexer"})
	}
	results = append(results,
		runhistory.Result{Reason: runresult.Added, ReleaseTitle: "Amber.Lantern.S01E05.1080p.WEB-DL-KIRI", TorrentName: "Amber.Lantern.S01E05.1080p.WEB-DL.H.264-KIRI", InstanceID: 1, InstanceName: "main"},
		runhistory.Result{Reason: runresult.DownloadFailed, ReleaseTitle: "Harbor.Signal.2026.1080p.WEB-DL-LUMA", Detail: "torrent download failed: HTTP 500 from indexer.example.invalid"},
	)
	recorder.Add(ctx, results...)
	recorder.Close(ctx)

	run.Status, run.CrossSeedsAdded, run.CandidatesFailed, run.CandidatesSkipped, run.TotalFeedItems = models.CrossSeedRunStatusPartial, 1, 1, 128, 130
	_, err = store.UpdateRun(ctx, run)
	require.NoError(t, err)

	instances, err := models.NewInstanceStore(rig.authDB, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(ctx, "library", "http://127.0.0.1:1", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	require.Equal(t, 1, instance.ID, "libraryRunsPath names instance 1")
	libraryRun, err := store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{InstanceID: instance.ID, Status: models.CrossSeedSearchRunStatusRunning, StartedAt: time.Now().UTC()})
	require.NoError(t, err)
	libraryRecorder := runhistory.New(rig.authDB, nil).Record(runhistory.Library, libraryRun.ID)
	libraryRecorder.Add(ctx,
		runhistory.Result{Reason: runresult.NoMatch, TorrentName: "Quiet.Orchard.2019.1080p.WEB-DL.H.264-KIRI"},
		runhistory.Result{Reason: runresult.Added, ReleaseTitle: "Quiet.Fields.2021.1080p.BluRay-NOVA", IndexerName: "Indexer", TorrentName: "Quiet.Fields.2021.1080p.WEB-DL.H.264-KIRI"},
	)
	libraryRecorder.Close(ctx)
	libraryRun.Status, libraryRun.Processed, libraryRun.TotalTorrents, libraryRun.CrossSeedsAdded = models.CrossSeedSearchRunStatusSuccess, 2, 2, 1
	require.NoError(t, store.UpdateSearchRun(ctx, libraryRun))
	return &crossSeedRunsRig{permissionRig: rig, runID: run.ID, libraryRunID: libraryRun.ID}
}

func (rig *crossSeedRunsRig) resultsPath(query string) string {
	return "/api/cross-seed/runs/" + strconv.FormatInt(rig.runID, 10) + "/results" + query
}

func (rig *crossSeedRunsRig) libraryResultsPath(query string) string {
	return "/api/cross-seed/search/runs/" + strconv.FormatInt(rig.libraryRunID, 10) + "/results" + query
}

const libraryRunsPath = "/api/cross-seed/search/runs?instanceId=1&limit=10"

func TestCrossSeedRunListReturnsRunRowsOnly(t *testing.T) {
	rig := newCrossSeedRunsRig(t)
	key := rig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: models.LevelRead})

	status, body := rig.send(t, http.MethodGet, "/api/cross-seed/runs?limit=10", key, nil)
	require.Equal(t, http.StatusOK, status, body)
	require.NotContains(t, body, `"results"`)
	require.NotContains(t, body, "Lantern.Coast")

	var list struct {
		Runs []struct {
			ID           int64                   `json:"id"`
			Counts       runhistory.ClassCounts  `json:"counts"`
			ReasonCounts runhistory.ReasonCounts `json:"reasonCounts"`
		} `json:"runs"`
		FilterCounts models.CrossSeedRunFilterCounts `json:"filterCounts"`
		Summary      struct {
			LastRun struct {
				ID int64 `json:"id"`
			} `json:"lastRun"`
			Added7Days  int `json:"added7Days"`
			Failed7Days int `json:"failed7Days"`
		} `json:"summary"`
		HasOlder bool `json:"hasOlder"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &list))
	require.Len(t, list.Runs, 1)
	require.Equal(t, rig.runID, list.Runs[0].ID)
	require.Equal(t, runhistory.ClassCounts{Added: 1, Skipped: 128, Failed: 1}, list.Runs[0].Counts)
	require.Equal(t, runhistory.ReasonCounts{"skipped": {"no_match": 128}, "added": {"added": 1}, "failed": {"download_failed": 1}}, list.Runs[0].ReasonCounts)
	require.Equal(t, models.CrossSeedRunFilterCounts{All: 1, Added: 1, Failed: 1}, list.FilterCounts)
	require.Equal(t, rig.runID, list.Summary.LastRun.ID)
	require.Equal(t, 1, list.Summary.Added7Days)
	require.Equal(t, 1, list.Summary.Failed7Days)
	require.False(t, list.HasOlder)

	status, body = rig.send(t, http.MethodGet, "/api/cross-seed/runs?filter=weekly", key, nil)
	require.Equal(t, http.StatusBadRequest, status, body)
}

func TestCrossSeedRunResultsRoute(t *testing.T) {
	rig := newCrossSeedRunsRig(t)
	key := rig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: models.LevelRead})

	read := func(query string) runhistory.Page {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, rig.url+rig.resultsPath(query), nil)
		require.NoError(t, err)
		req.Header.Set("X-API-Key", key)
		resp, err := http.DefaultClient.Do(req)
		require.NoError(t, err)
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		require.NoError(t, err)
		require.Equal(t, http.StatusOK, resp.StatusCode, string(body))
		var page runhistory.Page
		require.NoError(t, json.Unmarshal(body, &page))
		return page
	}

	first := read("")
	require.Len(t, first.Results, 100, "the first page holds 100 results")
	require.Equal(t, "download_failed", first.Results[0].Reason, "failed results come first")
	require.Equal(t, "added", first.Results[1].Reason)
	require.Equal(t, 130, first.Total)
	require.Equal(t, runhistory.ClassCounts{Added: 1, Skipped: 128, Failed: 1}, first.ClassCounts)
	require.Equal(t, runhistory.ReasonCounts{"skipped": {"no_match": 128}, "added": {"added": 1}, "failed": {"download_failed": 1}}, first.ReasonCounts)
	require.True(t, first.ResultsKept)
	require.True(t, first.SkippedKept)
	require.Equal(t, int64(130), first.UpTo)

	second := read("?offset=100&upTo=" + strconv.FormatInt(first.UpTo, 10))
	require.Len(t, second.Results, 30, "Show more reads the next results")

	require.Len(t, read("?limit=200").Results, 130)
	require.Equal(t, []string{"Harbor.Signal.2026.1080p.WEB-DL-LUMA"}, titlesOf(read("?class=failed").Results))
	require.Equal(t, []string{"Amber.Lantern.S01E05.1080p.WEB-DL-KIRI"}, titlesOf(read("?q=h.264-kiri").Results), "q matches the name of the local torrent")
	require.Equal(t, []string{"Amber.Lantern.S01E05.1080p.WEB-DL-KIRI"}, titlesOf(read("?q=amber+lantern").Results), "a search with a space finds a name with dots")
	require.Equal(t, 128, read("?reason=no_match&limit=1").Total)

	for _, query := range []string{"?limit=0", "?limit=201", "?offset=-1", "?class=pending", "?upTo=x"} {
		status, body := rig.send(t, http.MethodGet, rig.resultsPath(query), key, nil)
		require.Equal(t, http.StatusBadRequest, status, "%s: %s", query, body)
	}
	status, body := rig.send(t, http.MethodGet, "/api/cross-seed/runs/999999/results", key, nil)
	require.Equal(t, http.StatusNotFound, status, body)
}

func TestLibraryRunListReturnsTheShapeOfTheRSSList(t *testing.T) {
	rig := newCrossSeedRunsRig(t)
	key := rig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: models.LevelRead})

	status, body := rig.send(t, http.MethodGet, libraryRunsPath, key, nil)
	require.Equal(t, http.StatusOK, status, body)
	require.NotContains(t, body, `"results"`)
	require.NotContains(t, body, "Quiet.Orchard")

	var list struct {
		Runs []struct {
			ID            int64                   `json:"id"`
			Processed     int                     `json:"processed"`
			TotalTorrents int                     `json:"totalTorrents"`
			ResultsKept   bool                    `json:"resultsKept"`
			Counts        runhistory.ClassCounts  `json:"counts"`
			ReasonCounts  runhistory.ReasonCounts `json:"reasonCounts"`
		} `json:"runs"`
		FilterCounts models.CrossSeedRunFilterCounts `json:"filterCounts"`
		Summary      struct {
			LastRun struct {
				ID int64 `json:"id"`
			} `json:"lastRun"`
			Added7Days int `json:"added7Days"`
		} `json:"summary"`
		HasOlder bool `json:"hasOlder"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &list))
	require.Len(t, list.Runs, 1)
	require.Equal(t, rig.libraryRunID, list.Runs[0].ID)
	require.True(t, list.Runs[0].ResultsKept)
	require.Equal(t, runhistory.ClassCounts{Added: 1, Skipped: 1}, list.Runs[0].Counts)
	require.Equal(t, runhistory.ReasonCounts{"skipped": {"no_match": 1}, "added": {"added": 1}}, list.Runs[0].ReasonCounts)
	require.Equal(t, models.CrossSeedRunFilterCounts{All: 1, Added: 1}, list.FilterCounts)
	require.Equal(t, rig.libraryRunID, list.Summary.LastRun.ID)
	require.Equal(t, 1, list.Summary.Added7Days)
	require.False(t, list.HasOlder)

	status, body = rig.send(t, http.MethodGet, "/api/cross-seed/search/runs?instanceId=1&filter=weekly", key, nil)
	require.Equal(t, http.StatusBadRequest, status, body)
}

func TestLibraryRunResultsRoute(t *testing.T) {
	rig := newCrossSeedRunsRig(t)
	key := rig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: models.LevelRead})

	status, body := rig.send(t, http.MethodGet, rig.libraryResultsPath(""), key, nil)
	require.Equal(t, http.StatusOK, status, body)
	var page runhistory.Page
	require.NoError(t, json.Unmarshal([]byte(body), &page))
	require.Len(t, page.Results, 2)
	require.Equal(t, "added", page.Results[0].Reason, "added results come before skipped results")
	require.Equal(t, "Quiet.Fields.2021.1080p.WEB-DL.H.264-KIRI", page.Results[0].TorrentName)
	require.Equal(t, "no_match", page.Results[1].Reason)
	require.Equal(t, "Quiet.Orchard.2019.1080p.WEB-DL.H.264-KIRI", page.Results[1].TorrentName)

	status, body = rig.send(t, http.MethodGet, rig.libraryResultsPath("?q=orchard"), key, nil)
	require.Equal(t, http.StatusOK, status, body)
	require.NoError(t, json.Unmarshal([]byte(body), &page))
	require.Len(t, page.Results, 1, "q matches the name of the Search candidate")

	status, body = rig.send(t, http.MethodGet, rig.libraryResultsPath("?class=pending"), key, nil)
	require.Equal(t, http.StatusBadRequest, status, body)
	status, body = rig.send(t, http.MethodGet, "/api/cross-seed/search/runs/999999/results", key, nil)
	require.Equal(t, http.StatusNotFound, status, body)
}

func TestCrossSeedRunRoutesNeedCrossSeedRead(t *testing.T) {
	rig := newCrossSeedRunsRig(t)
	other := rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})

	for _, path := range []string{"/api/cross-seed/runs", rig.resultsPath(""), libraryRunsPath, rig.libraryResultsPath("")} {
		status, body := rig.send(t, http.MethodGet, path, other, nil)
		require.Equal(t, http.StatusForbidden, status, "%s: %s", path, body)
		require.Equal(t, "API key needs Cross-seed: read\n", body, path)
	}
}

func TestCrossSeedRunRoutesRefuseAKeyWithAnInstanceLimit(t *testing.T) {
	rig := newCrossSeedRunsRig(t)
	limited := newUsedAPIKey(t, rig.authDB, "limited", models.AllPermissions(), []int{1})

	for _, path := range []string{"/api/cross-seed/runs", rig.resultsPath(""), libraryRunsPath, rig.libraryResultsPath("")} {
		status, body := rig.send(t, http.MethodGet, path, limited, nil)
		require.Equal(t, http.StatusForbidden, status, "%s: %s", path, body)
		require.Equal(t, spansInstancesBody, body, path)
	}
}

func titlesOf(lines []runhistory.Line) []string {
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		out = append(out, line.Title)
	}
	return out
}

type libraryListBody struct {
	Runs []struct {
		ID         int64                    `json:"id"`
		InstanceID int                      `json:"instanceId"`
		Added      int                      `json:"crossSeedsAdded"`
		Counts     runhistory.ClassCounts   `json:"counts"`
		Sources    []models.SearchRunSource `json:"sources"`
	} `json:"runs"`
	FilterCounts models.CrossSeedRunFilterCounts `json:"filterCounts"`
	Summary      struct {
		LastRun *struct {
			ID     int64                  `json:"id"`
			Counts runhistory.ClassCounts `json:"counts"`
		} `json:"lastRun"`
		Added7Days int `json:"added7Days"`
	} `json:"summary"`
	HasOlder bool `json:"hasOlder"`
}

func (rig *crossSeedRunsRig) serveCrossSeed(t *testing.T, features []string) {
	t.Helper()
	store, err := models.NewCrossSeedStore(rig.authDB, make([]byte, 32))
	require.NoError(t, err)
	deps := rig.deps
	deps.CrossSeedService = crossseed.NewService(crossseed.Parts{
		Instances: deps.InstanceStore, Sync: deps.SyncManager, Torznab: deps.JackettService, CrossSeedStore: store, Settings: store,
		ProgramRunner: externalprograms.NewService(nil, nil, nil), Notifier: deps.NotificationService, SystemNotices: deps.SystemNotices,
		MetadataCredsRevision: store.GetSeasonPackTVDBCredentialsUpdatedAt, MetadataCredentials: store.GetDecryptedSeasonPackTVDBCredentials,
		MetadataTransport: testutil.NoNetwork{}, HelperTorrents: deps.Transfers, Activity: activity.NopPublisher{},
		RunHistory: runhistory.New(rig.authDB, nil), Experimental: experimental.New(features),
	})
	router, err := NewServer(deps).Handler()
	require.NoError(t, err)
	srv := httptest.NewServer(router)
	t.Cleanup(srv.Close)
	rig.url = srv.URL
}

func (rig *crossSeedRunsRig) combinedRun(t *testing.T) int64 {
	t.Helper()
	store, err := models.NewCrossSeedStore(rig.authDB, make([]byte, 32))
	require.NoError(t, err)
	run, err := store.CreateSearchRun(t.Context(), &models.CrossSeedSearchRun{
		Status: models.CrossSeedSearchRunStatusSuccess, StartedAt: time.Now().UTC(), CrossSeedsAdded: 3,
		Sources: []models.SearchRunSource{
			{InstanceID: 1, InstanceName: "Movies", State: models.SearchSourceCompleted, CrossSeedsAdded: 3},
			{InstanceID: 2, InstanceName: "TV", State: models.SearchSourceCompleted},
			{InstanceID: 4, InstanceName: "Music", State: models.SearchSourceNothingDue},
		},
	})
	require.NoError(t, err)
	recorder := runhistory.New(rig.authDB, nil).RecordBySource(run.ID, func(ctx context.Context, tx dbinterface.TxQuerier) error {
		return store.SaveCombinedRun(ctx, tx, run)
	})
	for range 3 {
		recorder.Add(t.Context(), runhistory.Result{Reason: runresult.Added, TorrentName: "Quiet.Fields.2021.1080p.WEB-DL.H.264-KIRI", InstanceID: 1, InstanceName: "Movies", CrossSeedInstanceID: 3, CrossSeedInstanceName: "Seeds"})
	}
	recorder.Add(t.Context(), runhistory.Result{Reason: runresult.NoMatch, TorrentName: "Quiet.Fields.2021.1080p.WEB-DL.H.264-KIRI", InstanceID: 2, InstanceName: "TV"})
	recorder.Close(t.Context())
	return run.ID
}

func TestLibraryRunRoutesReadCombinedRunsOnlyWithTheFeatureOn(t *testing.T) {
	const runsPath = "/api/cross-seed/search/runs"
	for _, on := range []bool{false, true} {
		t.Run(strconv.FormatBool(on), func(t *testing.T) {
			rig := newCrossSeedRunsRig(t)
			features := []string{}
			if on {
				features = append(features, string(experimental.MultiInstanceLibraryScan))
			}
			rig.serveCrossSeed(t, features)
			combined := rig.combinedRun(t)
			results := runsPath + "/" + strconv.FormatInt(combined, 10) + "/results"
			key := rig.key(t, models.Permission{Area: models.AreaCrossSeed, Level: models.LevelRead})
			get := func(path string, want int) string {
				t.Helper()
				status, body := rig.send(t, http.MethodGet, path, key, nil)
				require.Equal(t, want, status, "%s: %s", path, body)
				return body
			}
			list := func(query string) libraryListBody {
				t.Helper()
				var body libraryListBody
				require.NoError(t, json.Unmarshal([]byte(get(runsPath+query, http.StatusOK)), &body))
				return body
			}
			page := func(path string) runhistory.Page {
				t.Helper()
				var body runhistory.Page
				require.NoError(t, json.Unmarshal([]byte(get(path, http.StatusOK)), &body))
				return body
			}

			get(runsPath+"?instanceId=x", http.StatusBadRequest)
			if !on {
				require.Contains(t, get(runsPath, http.StatusBadRequest), "instanceId query parameter is required")
				require.Len(t, list("?instanceId=1").Runs, 1)
				require.Empty(t, list("?instanceId=2").Runs)
				require.Contains(t, get(results, http.StatusNotFound), "Run not found")
				require.Len(t, page(rig.libraryResultsPath("?instanceId=9")).Results, 2, "the results route takes no instance")
				return
			}

			all := list("")
			require.Equal(t, models.CrossSeedRunFilterCounts{All: 2, Added: 2}, all.FilterCounts)
			require.Equal(t, []int64{combined, rig.libraryRunID}, []int64{all.Runs[0].ID, all.Runs[1].ID})
			require.Equal(t, [2]int{0, 1}, [2]int{all.Runs[0].InstanceID, all.Runs[1].InstanceID})
			require.Equal(t, runhistory.ClassCounts{Added: 3, Skipped: 1}, all.Runs[0].Counts)
			require.Len(t, all.Runs[0].Sources, 3)
			require.Equal(t, map[string]int{"no_match": 1}, all.Runs[0].Sources[1].ReasonCounts)
			require.Equal(t, 4, all.Summary.Added7Days)
			first := list("?limit=1")
			require.True(t, first.HasOlder)
			require.Equal(t, rig.libraryRunID, list("?limit=1&offset=1").Runs[0].ID)

			tv := list("?instanceId=2")
			require.Equal(t, models.CrossSeedRunFilterCounts{All: 1}, tv.FilterCounts)
			require.Equal(t, combined, tv.Runs[0].ID)
			require.Zero(t, tv.Runs[0].Added)
			require.Equal(t, runhistory.ClassCounts{Skipped: 1}, tv.Runs[0].Counts)
			require.Equal(t, runhistory.ClassCounts{Skipped: 1}, tv.Summary.LastRun.Counts)
			require.Zero(t, tv.Summary.Added7Days)
			require.Empty(t, list("?instanceId=2&filter=added").Runs)
			require.NotContains(t, get(runsPath+"?instanceId=4", http.StatusOK), `"reasonCounts":null`, "an instance without a result has empty counts")
			require.Equal(t, 3, list("?instanceId=1&filter=added").Runs[0].Added)

			require.Equal(t, runhistory.ClassCounts{Added: 3, Skipped: 1}, page(results).ClassCounts)
			added := page(results + "?instanceId=1&q=fields&limit=2&offset=1")
			require.Equal(t, 3, added.Total)
			require.Len(t, added.Results, 2)
			require.Equal(t, [2]string{"Movies", "Seeds"}, [2]string{added.Results[0].InstanceName, added.Results[0].CrossSeedInstanceName})
			require.Equal(t, runhistory.ClassCounts{Skipped: 1}, page(results+"?instanceId=2").ClassCounts)
			require.Len(t, page(rig.libraryResultsPath("?instanceId=1")).Results, 2, "a run over one instance reads as before")
			get(rig.libraryResultsPath("?instanceId=2"), http.StatusNotFound)
			get(results+"?instanceId=9", http.StatusNotFound)
			get(results+"?instanceId=0", http.StatusBadRequest)

			other := rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})
			limited := newUsedAPIKey(t, rig.authDB, "limited", models.AllPermissions(), []int{1})
			for _, path := range []string{runsPath, runsPath + "?instanceId=1", results, results + "?instanceId=1"} {
				status, body := rig.send(t, http.MethodGet, path, other, nil)
				require.Equal(t, http.StatusForbidden, status, body)
				status, body = rig.send(t, http.MethodGet, path, limited, nil)
				require.Equal(t, http.StatusForbidden, status, body)
				require.Equal(t, spansInstancesBody, body, "a key with an instance limit reads no run of another instance")
			}
		})
	}
}
