// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/syncsnap"
)

func TestATrackerEditMovesTheTrackerCountsOfTheEditedTorrentsOnly(t *testing.T) {
	t.Parallel()
	const (
		oldURL = "https://old.example.invalid/announce"
		newURL = "https://new.example.invalid/announce"
	)
	for name, tc := range map[string]struct {
		urls TrackerURLs
		want map[string]int
	}{
		"edit a tracker":                       {TrackerURLs{Old: oldURL, New: newURL}, map[string]int{"old.example.invalid": 1, "new.example.invalid": 1}},
		"edit a tracker within its own domain": {TrackerURLs{Old: oldURL, New: "https://old.example.invalid/other"}, map[string]int{"old.example.invalid": 2}},
		"add a tracker":                        {TrackerURLs{Added: []string{" " + newURL + " "}}, map[string]int{"old.example.invalid": 2, "new.example.invalid": 1}},
		"remove a tracker":                     {TrackerURLs{Removed: []string{oldURL}}, map[string]int{"old.example.invalid": 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			sm := NewSyncManager(nil, nil)
			mapping := newValidatedTrackerMapping()
			for _, hash := range []string{hashA, hashB} {
				mapping.HashToDomains[hash] = map[string]struct{}{"old.example.invalid": {}}
			}
			mapping.DomainToHashes["old.example.invalid"] = map[string]struct{}{hashA: {}, hashB: {}}
			sm.setValidatedTrackerMapping(1, mapping)

			sm.editTrackers(t.Context(), 1, nil, tc.urls, []string{hashA})

			counts := make(map[string]int)
			for domain, hashes := range mapping.DomainToHashes {
				counts[domain] = len(hashes)
			}
			require.Equal(t, tc.want, counts, "a write with no live client still moves the counts of the torrents it names")
		})
	}
}

func TestRemovingATrackerPreservesFiltersForOtherDomainsWithoutMainData(t *testing.T) {
	t.Parallel()
	const oldURL = "https://old.example.invalid/announce"
	const keepURL = "https://keep.example.invalid/announce"
	sm := NewSyncManager(nil, nil)
	client := &Client{instanceID: 1}
	torrent := &qbt.Torrent{Hash: hashA, Tracker: oldURL, TrackersCount: 2}
	sm.setValidatedTrackerMapping(1, newValidatedTrackerMapping())
	sm.editTrackers(t.Context(), 1, client, TrackerURLs{Added: []string{oldURL, keepURL}}, []string{hashA})
	_, pending := client.trackerExclusionSnapshot()
	require.Empty(t, pending, "adding trackers must not retain the torrent for removal")

	sm.editTrackers(t.Context(), 1, client, TrackerURLs{Removed: []string{oldURL}}, []string{hashA})
	rule := sm.torrentListRuleFor(client, FilterOptions{Trackers: []string{"keep.example.invalid"}}, nil, nil, false)
	require.True(t, rule.match(torrent))

	sm.editTrackers(t.Context(), 1, client, TrackerURLs{Removed: []string{keepURL}}, []string{hashA})
	noTracker := sm.torrentListRuleFor(client, FilterOptions{Trackers: []string{""}}, nil, nil, false)
	require.True(t, noTracker.match(torrent), "the primary tracker and count still describe both removed URLs")
}

func TestRemovingATrackerKeepsAnUnsyncedURLOnItsHost(t *testing.T) {
	t.Parallel()
	rig := newFlagsRig(t)
	t.Cleanup(rig.sm.StopSyncsAfterWrites)
	rig.pass(t)
	rig.sm.removeHashFromTrackerMapping(1, flagsHashDown, "down.example.invalid")
	rig.set(func() {
		rig.torrents[flagsHashDown].trackers = []qbt.TorrentTracker{{Url: "https://down.example.invalid/second"}}
	})
	require.NoError(t, rig.sm.RemoveTorrentTrackers(t.Context(), 1, flagsHashDown, "https://down.example.invalid/announce"))
	require.Equal(t, []string{"down.example.invalid"}, rig.sm.trackerDomainsForFilter(1)[flagsHashDown])
}

func TestAnOlderTrackerReadCannotUndoTheLastRemoval(t *testing.T) {
	t.Parallel()
	const second = "https://down.example.invalid/second"
	rig := newFlagsRig(t)
	rig.pass(t)
	client, err := rig.sm.clientPool.GetClient(t.Context(), 1)
	require.NoError(t, err)
	rig.set(func() { rig.torrents[flagsHashDown].trackers = []qbt.TorrentTracker{{Url: second}} })
	remove := func(url string) {
		rig.sm.editTrackers(t.Context(), 1, client, TrackerURLs{Removed: []string{url}}, []string{flagsHashDown})
	}
	first := true
	serveInProcess(client.api, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rig.srv.Config.Handler.ServeHTTP(w, r)
		if first && r.URL.Path == "/api/v2/torrents/trackers" {
			first = false
			rig.set(func() { rig.torrents[flagsHashDown].trackers = nil })
			remove(second)
		}
	}))
	remove("https://down.example.invalid/announce")
	noTracker := rig.sm.torrentListRuleFor(client, FilterOptions{Trackers: []string{""}}, nil, nil, false)
	require.True(t, noTracker.match(&qbt.Torrent{Hash: flagsHashDown}), "the last URL was removed before the first read returned")
}

func TestAnOlderTrackerReadCannotUndoAnAddition(t *testing.T) {
	t.Parallel()
	const removed = "https://ok.example.invalid/announce\nhttps://second.example.invalid/announce"
	rig := newFlagsRig(t)
	rig.pass(t)
	rig.sm.StopSyncsAfterWrites()
	client, err := rig.sm.clientPool.GetClient(t.Context(), 1)
	require.NoError(t, err)
	var addErr error
	serveInProcess(client.api, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v2/torrents/trackers" {
			_, _ = w.Write([]byte("[]"))
			addErr = rig.sm.AddTorrentTrackers(t.Context(), 1, flagsHashHealthy, "https://ok.example.invalid/new")
			return
		}
		rig.srv.Config.Handler.ServeHTTP(w, r)
	}))
	require.NoError(t, rig.sm.RemoveTorrentTrackers(t.Context(), 1, flagsHashHealthy, removed))
	require.NoError(t, addErr)
	view := TorrentListView{InstanceID: 1, CacheOnly: true, SidebarCounts: true, Filters: FilterOptions{Trackers: []string{"ok.example.invalid"}}}
	result, err := rig.sm.ListTorrents(t.Context(), view)
	require.NoError(t, err)
	require.Equal(t, 1, result.Total)
	require.Equal(t, 1, result.Counts.Trackers["ok.example.invalid"])
	require.Zero(t, result.Counts.Trackers["second.example.invalid"])
	require.Zero(t, result.Counts.Trackers[""])
}

func TestTrackerHealthCannotReinstateARemovedDomain(t *testing.T) {
	t.Parallel()
	rig := newFlagsRig(t)
	rig.pass(t)
	client, err := rig.sm.clientPool.GetClient(t.Context(), 1)
	require.NoError(t, err)
	started := time.Now()
	main := resolveMainData(client.SyncOwner(), mainDataReadCached)
	snapshot := client.SyncOwner().SnapshotUnchecked()
	rig.sm.editTrackers(t.Context(), 1, client, TrackerURLs{Removed: []string{"https://second.example.invalid/announce"}}, []string{flagsHashHealthy})
	rig.sm.applyTrackerHealthRefreshResult(client, snapshot.Torrents(), nil, main, snapshot.Time(), started, true)
	require.Equal(t, []string{"ok.example.invalid"}, rig.sm.trackerDomainsForFilter(1)[flagsHashHealthy])
}

func TestSyncAlreadyInFlightCannotReinstateTheLastTracker(t *testing.T) {
	t.Parallel()
	rig := newFlagsRig(t)
	rig.pass(t)
	client, err := rig.sm.clientPool.GetClient(t.Context(), 1)
	require.NoError(t, err)
	serveInProcess(client.api, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rig.srv.Config.Handler.ServeHTTP(w, r)
		if r.URL.Path == "/api/v2/sync/maindata" {
			rig.set(func() { rig.torrents[flagsHashDown].trackers = nil })
			rig.sm.editTrackers(r.Context(), 1, client, TrackerURLs{Removed: []string{"https://down.example.invalid/announce"}}, []string{flagsHashDown})
		}
	}))
	require.NoError(t, client.SyncOwner().Sync(t.Context()))
	main := resolveMainData(client.SyncOwner(), mainDataReadCached)
	snapshot := client.SyncOwner().SnapshotUnchecked()
	torrents := snapshot.Torrents()
	rig.sm.applyTrackerHealthRefreshResult(client, torrents, nil, main, snapshot.Time(), time.Now(), true)
	counts := rig.sm.calculateCountsFromTorrentsWithTrackers(t.Context(), client, torrents, main, false, false)
	require.Equal(t, 1, counts.Trackers[""])
	require.NotContains(t, counts.Trackers, "down.example.invalid")
}

func TestLastTrackerStaysRemovedWhenItsMembershipSyncsBeforeTheTorrent(t *testing.T) {
	t.Parallel()
	const oldURL = "https://old.example.invalid/announce"
	sm := NewSyncManager(nil, nil)
	client := &Client{instanceID: 1}
	source := syncsnap.NewSource()
	client.handleSyncUpdate(source.Update(t, qbt.Torrent{Hash: hashA, Tracker: oldURL, TrackersCount: 1}))
	sm.editTrackers(t.Context(), 1, client, TrackerURLs{Removed: []string{oldURL}}, []string{hashA})

	counts := func(update qbt.SyncUpdate) map[string]int {
		client.handleSyncUpdate(update)
		main := &qbt.MainData{Trackers: update.Trackers}
		return sm.calculateCountsFromTorrentsWithTrackers(t.Context(), client, update.Snapshot.Torrents(), main, false, false).Trackers
	}
	stale := source.Partial(t, `{"rid":2,"trackers":{"`+oldURL+`":["`+hashA+`","`+hashB+`"]}}`)
	require.Equal(t, map[string]int{"": 1}, counts(stale))
	membership := source.Partial(t, `{"rid":3,"trackers":{"`+oldURL+`":["`+hashB+`"]}}`)
	require.Equal(t, map[string]int{"": 1}, counts(membership))
	summary := source.Partial(t, `{"rid":4,"torrents":{"`+hashA+`":{"tracker":"","trackers_count":0}}}`)
	require.Equal(t, map[string]int{"": 1}, counts(summary))
	restored := source.Partial(t, `{"rid":5,"trackers":{"`+oldURL+`":["`+hashA+`","`+hashB+`"]}}`)
	require.Equal(t, map[string]int{"old.example.invalid": 1}, counts(restored))
}

func TestRemoveTrackersSendsTheExactAddressesToQBittorrent(t *testing.T) {
	t.Parallel()
	const escaped = "https://bay.example.invalid/some%2Fthing?a=7&b=4"
	const pipe = "https://bay.example.invalid/a|b"
	const other = "udp://shore.example.invalid:9999/test"
	for name, tc := range map[string]struct {
		version string
		decode  bool
		urls    []string
		refuse  bool
	}{
		"ASCII URLs need no version lookup": {"", false, []string{other, other + "\x7f2"}, false},
		"four-part release":                 {"v4.4.3.1", false, []string{escaped}, false},
		"beta before URL decoding":          {"v5.0.0beta1", false, []string{escaped}, false},
		"RC with URL decoding":              {"v5.3.0rc1", true, []string{escaped}, false},
		"5.0.3 takes the URL as listed":     {"v5.0.3", false, []string{escaped}, false},
		"5.0.4 decodes once":                {"v5.0.4", true, []string{escaped}, false},
		"a pipe belongs to one URL":         {"v5.3.1", true, []string{other, pipe}, false},
		"a pipe on the old API":             {"v5.0.3", false, []string{pipe}, true},
		"unknown decoding rules":            {"v5.3.0unknown1", false, []string{escaped}, true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			received := make(chan []string, 2)
			rig := newWritePathRig(t, &stubFilesManager{}, func(stub http.Handler) http.Handler {
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					switch r.URL.Path {
					case "/api/v2/app/version":
						_, _ = w.Write([]byte(tc.version))
					case "/api/v2/torrents/removeTrackers":
						urls := strings.Split(r.FormValue("urls"), "|")
						if tc.decode {
							for i, raw := range urls {
								urls[i], _ = url.PathUnescape(raw)
							}
						}
						received <- urls
					default:
						stub.ServeHTTP(w, r)
					}
				})
			}, hashA)
			err := rig.sm.RemoveTorrentTrackers(t.Context(), 1, hashA, strings.Join(tc.urls, "\r\n"))
			if tc.refuse {
				require.Error(t, err)
				require.Empty(t, received)
				return
			}
			require.NoError(t, err)
			require.Len(t, received, 1)
			require.Equal(t, tc.urls, <-received)
		})
	}
}

func TestRefusedRemovalKeepsTheTrackerURLPrivate(t *testing.T) {
	t.Parallel()
	rig := newWritePathRig(t, &stubFilesManager{}, nil, hashA)
	err := rig.sm.RemoveTorrentTrackers(t.Context(), 1, hashA, "https://bay.example.invalid/private-marker")
	require.Error(t, err)
	require.NotContains(t, err.Error(), "private-marker")
}
