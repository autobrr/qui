// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"context"
	"encoding/json/v2"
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
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/externalprograms"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil"
)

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

type searchEvents chan struct{}

func (e searchEvents) Publish(event activity.Event) {
	if event.Kind == activity.KindCrossSeedSearch {
		e <- struct{}{}
	}
}

func (e searchEvents) waitRunEnd(t *testing.T) {
	t.Helper()
	timeout := time.After(time.Minute)
	for range 2 {
		select {
		case <-e:
		case <-timeout:
			t.Fatal("the run did not start and end")
		}
	}
}

func (rig *crossSeedRunsRig) serveCrossSeed(t *testing.T, features []string) {
	t.Helper()
	store, err := models.NewCrossSeedStore(rig.authDB, make([]byte, 32))
	require.NoError(t, err)
	rig.events = make(searchEvents, 2)
	noMatch := testutil.ServeInProcess(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"status":"success","response":{"results":[]}}`))
	}))
	deps := rig.deps
	deps.CrossSeedService = crossseed.NewService(crossseed.Parts{
		Instances: deps.InstanceStore, Sync: deps.SyncManager, Torznab: deps.JackettService, CrossSeedStore: store, Settings: store,
		ProgramRunner: externalprograms.NewService(nil, nil, nil), Notifier: deps.NotificationService, SystemNotices: deps.SystemNotices,
		MetadataCredsRevision: store.GetSeasonPackTVDBCredentialsUpdatedAt, MetadataCredentials: store.GetDecryptedSeasonPackTVDBCredentials,
		MetadataTransport: testutil.NoNetwork{}, HelperTorrents: deps.Transfers, Activity: rig.events,
		GazelleRoute: func(gazellemusic.Site) gazellemusic.Route {
			return gazellemusic.Route{BaseURL: "http://ops.test", Transport: noMatch}
		},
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
