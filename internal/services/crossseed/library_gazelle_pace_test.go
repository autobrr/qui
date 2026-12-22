// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"net/http"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil"
)

const (
	opsHost = "orpheus.network"
	redHost = "redacted.sh"
)

var paceTorrents = []qbt.Torrent{
	{Hash: "1111111111111111111111111111111111111111", Name: "Lumen Harbor - Quiet Tides (2024) [FLAC]", Size: 123, Progress: 1, Tracker: otherTracker},
	{Hash: "2222222222222222222222222222222222222222", Name: "Cedar Vale - Low Lanterns (2023) [FLAC]", Size: 456, Progress: 1, Tracker: otherTracker},
	{Hash: "3333333333333333333333333333333333333333", Name: "North Pier - Glass Weather (2022) [FLAC]", Size: 789, Progress: 1, Tracker: otherTracker},
}

func answerNoMatch(req siteRequest, w http.ResponseWriter) {
	switch req.action {
	case "browse":
		_, _ = w.Write([]byte(`{"status":"success","response":{"results":[]}}`))
	case "torrent":
		_, _ = w.Write([]byte(`{"status":"failure","error":"bad hash parameter"}`))
	default:
		_, _ = w.Write([]byte(`{"status":"success","response":{}}`))
	}
}

type gazellePaceRig struct {
	f     *scheduleFixture
	sites map[string]*cooldownSite
}

func newGazellePaceRig(t *testing.T, dbName string, torrents []qbt.Torrent, sites map[string]*cooldownSite) *gazellePaceRig {
	t.Helper()
	torrents = slices.Clone(torrents)
	for i := range torrents {
		torrents[i].AddedOn = time.Now().Unix()
	}
	f := newScheduleFixture(t, dbName, "http://127.0.0.1:1", torrents...)
	for _, torrent := range torrents {
		f.qbt.filesByHash[torrent.Hash] = qbt.TorrentFiles{{Name: torrent.Name + "/01 - " + torrent.Name + ".flac", Size: torrent.Size}}
	}
	_, err := f.store.UpsertSettings(t.Context(), &models.CrossSeedAutomationSettings{GazelleEnabled: true, OrpheusAPIKey: "ops-key", RedactedAPIKey: "red-key"})
	require.NoError(t, err)
	f.svc.gazelleSlots = gazellemusic.NewUnpacedRequestSlots()
	f.svc.gazelleRoute = func(site gazellemusic.Site) gazellemusic.Route {
		return gazellemusic.Route{BaseURL: "http://" + site.ShortName + ".test", Transport: testutil.ServeInProcess(sites[site.Host])}
	}
	return &gazellePaceRig{f: f, sites: sites}
}

func (r *gazellePaceRig) saveSearchSettings(t *testing.T, pick models.SitePick, interval int) {
	t.Helper()
	_, err := r.f.svc.PatchSearchSettings(t.Context(), SearchSettingsPatch{
		InstanceIDSet:   true,
		InstanceID:      &r.f.instanceID,
		SitePick:        &pick,
		IntervalSeconds: new(interval),
	})
	require.NoError(t, err)
	r.f.drainWake()
}

func (r *gazellePaceRig) startManual(t *testing.T) *models.CrossSeedSearchRun {
	t.Helper()
	settings, err := r.f.svc.GetSearchSettings(t.Context())
	require.NoError(t, err)
	run, err := r.f.svc.StartSearchRun(t.Context(), SearchRunOptions{InstanceID: r.f.instanceID, SitePick: settings.SitePick, IntervalSeconds: settings.IntervalSeconds})
	require.NoError(t, err)
	return run
}

func (r *gazellePaceRig) startScheduled(t *testing.T) *models.CrossSeedSearchRun {
	t.Helper()
	run, err := r.f.svc.RunScheduledSearchNow(t.Context())
	require.NoError(t, err)
	return run
}

func (r *gazellePaceRig) finishedRun(t *testing.T, id int64) *models.CrossSeedSearchRun {
	t.Helper()
	r.f.waitRunEnd(t)
	run, err := r.f.store.GetSearchRun(t.Context(), id)
	require.NoError(t, err)
	return run
}

func (r *gazellePaceRig) failedResults(t *testing.T, run *models.CrossSeedSearchRun) []runhistory.Line {
	t.Helper()
	page, err := r.f.svc.SearchRunResults(t.Context(), run.ID, runhistory.Query{Class: runresult.ClassFailed})
	require.NoError(t, err)
	return page.Results
}

func TestLibraryScanExplainsSkippedSitesAndEmptySearches(t *testing.T) {
	for _, tt := range []struct {
		name           string
		seeded         bool
		reason, detail string
	}{
		{"seeded on both", true, "no_site", "Redacted (source site) · Orpheus (you already seed it there)"},
		{"nothing returned", false, "no_match", "Orpheus (filename search returned no results)"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			source := paceTorrents[0]
			source.Tracker = redTracker
			torrents := []qbt.Torrent{source}
			if tt.seeded {
				duplicate := source
				duplicate.Hash, duplicate.Tracker = paceTorrents[1].Hash, "https://home.opsfet.ch"
				torrents = append(torrents, duplicate)
			}
			ops := newCooldownSite(answerNoMatch)
			rig := newGazellePaceRig(t, "crossseed-gazelle-detail", torrents, map[string]*cooldownSite{opsHost: ops, redHost: newCooldownSite(answerNoMatch)})
			rig.saveSearchSettings(t, models.SitePick{GazelleSites: []string{redHost, opsHost}}, 0)
			run := rig.finishedRun(t, rig.startManual(t).ID)
			page, err := rig.f.svc.SearchRunResults(t.Context(), run.ID, runhistory.Query{Class: runresult.ClassSkipped})
			require.NoError(t, err)
			require.Len(t, page.Results, 1)
			require.Equal(t, tt.reason, page.Results[0].Reason)
			require.Equal(t, tt.detail, page.Results[0].Detail)
		})
	}
}

func TestLibraryScan_GazelleOnlyRunDoesNotSleepBetweenTorrents(t *testing.T) {
	for _, start := range []struct {
		name string
		run  func(*gazellePaceRig, *testing.T) *models.CrossSeedSearchRun
	}{
		{name: "manual start", run: (*gazellePaceRig).startManual},
		{name: "scheduled start", run: (*gazellePaceRig).startScheduled},
	} {
		t.Run(start.name, func(t *testing.T) {
			ops := newCooldownSite(answerNoMatch)
			rig := newGazellePaceRig(t, "crossseed-gazelle-pace-no-sleep", paceTorrents, map[string]*cooldownSite{opsHost: ops})
			rig.saveSearchSettings(t, models.SitePick{GazelleSites: []string{opsHost}}, 300)

			started := start.run(rig, t)
			require.Zero(t, started.IntervalSeconds, "a Gazelle-only run has no interval")
			run := rig.finishedRun(t, started.ID)

			require.Equal(t, models.CrossSeedSearchRunStatusSuccess, run.Status)
			require.Equal(t, len(paceTorrents), run.Processed)
			browsed := requestsOf(ops.seen(), "browse")
			require.Len(t, browsed, len(paceTorrents), "each torrent asks Orpheus")
			require.Less(t, browsed[len(browsed)-1].at.Sub(browsed[0].at), 5*time.Second, "the run asks the next torrent without the stored interval")
		})
	}
}

func TestLibraryScan_WaitsOutARedOpsCooldownBeforeTheNextTorrent(t *testing.T) {
	prevTimeout := gazelleSearchTimeout
	gazelleSearchTimeout = 500 * time.Millisecond
	t.Cleanup(func() { gazelleSearchTimeout = prevTimeout })
	var refused atomic.Bool
	ops := newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
		if refused.CompareAndSwap(false, true) {
			refuseFor(w, time.Second)
			return
		}
		answerNoMatch(req, w)
	})
	rig := newGazellePaceRig(t, "crossseed-gazelle-pace-cooldown", paceTorrents[:2], map[string]*cooldownSite{opsHost: ops})
	rig.saveSearchSettings(t, models.SitePick{GazelleSites: []string{opsHost}}, 60)

	run := rig.finishedRun(t, rig.startManual(t).ID)

	failed := rig.failedResults(t, run)
	require.Len(t, failed, 1, "only the refused lookup fails")
	requests := ops.seen()
	require.Len(t, requests, 2, "the refused torrent stops at the refusal, and the next torrent asks once")
	require.GreaterOrEqual(t, requests[1].at.Sub(requests[0].at), time.Second, "the next torrent waits out the cooldown")
}

func TestLibraryScan_LookupRefusedForAShortCooldownIsAskedAgainAndCompletes(t *testing.T) {
	const cooldown = 50 * time.Millisecond
	var refused atomic.Bool
	ops := newCooldownSite(func(req siteRequest, w http.ResponseWriter) {
		if refused.CompareAndSwap(false, true) {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"status":"failure","error":"Rate limit exceeded","info":{"source":"Orpheus","ttl":0.05}}`))
			return
		}
		answerNoMatch(req, w)
	})
	rig := newGazellePaceRig(t, "crossseed-gazelle-pace-retry", paceTorrents[:2], map[string]*cooldownSite{opsHost: ops})
	rig.saveSearchSettings(t, models.SitePick{GazelleSites: []string{opsHost}}, 60)

	run := rig.finishedRun(t, rig.startManual(t).ID)

	require.Equal(t, models.CrossSeedSearchRunStatusSuccess, run.Status)
	require.Empty(t, rig.failedResults(t, run), "the refused lookup is asked again, so no lookup fails")
	requests := ops.seen()
	require.Len(t, requests, 3, "the refused lookup, the same lookup again, and the next torrent")
	require.Equal(t, requests[0].query, requests[1].query, "the lookup that Orpheus refused is the one asked again")
	require.NotEqual(t, requests[1].query, requests[2].query)
	require.GreaterOrEqual(t, requests[1].at.Sub(requests[0].at), cooldown, "the lookup waits out the cooldown before it asks again")
}

func TestLibraryScan_DoesNotWaitOnACooldownOutsideItsScope(t *testing.T) {
	ops := newCooldownSite(func(_ siteRequest, w http.ResponseWriter) { refuseFor(w, time.Minute) })
	red := newCooldownSite(answerNoMatch)
	rig := newGazellePaceRig(t, "crossseed-gazelle-pace-scope", paceTorrents[:2], map[string]*cooldownSite{opsHost: ops, redHost: red})
	_, _, err := rig.f.svc.CheckGazelleKeys(t.Context(), &models.CrossSeedAutomationSettings{GazelleEnabled: true, OrpheusAPIKey: "ops-key"})
	require.NoError(t, err)
	require.Len(t, ops.seen(), 1, "Orpheus refused the key check and is in a cooldown")
	rig.saveSearchSettings(t, models.SitePick{GazelleSites: []string{redHost}}, 60)

	run := rig.finishedRun(t, rig.startManual(t).ID)

	require.Empty(t, rig.failedResults(t, run))
	require.Len(t, requestsOf(red.seen(), "browse"), 2, "the Redacted-only scan asks Redacted for each torrent")
	require.Len(t, ops.seen(), 1, "the scan sends Orpheus nothing")
}

func TestResolvedSitePickGazellePace_AHashLookupAndAFilenameSearchAtThePaceOfTheSlowestAskedSite(t *testing.T) {
	const anOrpheusHashLookupThenAFilenameSearch = 2*time.Second + 10909090910*time.Nanosecond
	both := []string{opsHost, redHost}
	tests := []struct {
		name string
		pick models.SitePick
		keys []string
		want time.Duration
	}{
		{name: "every site with both keys", pick: models.SitePick{}, keys: both, want: anOrpheusHashLookupThenAFilenameSearch},
		{name: "Redacted alone", pick: models.SitePick{GazelleSites: []string{redHost}}, keys: both, want: 2 * time.Second},
		{name: "both picked, only a Redacted key", pick: models.SitePick{GazelleSites: both}, keys: []string{redHost}, want: 2 * time.Second},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, resolvedSitePick{pick: tc.pick}.gazellePace(tc.keys))
		})
	}
}
