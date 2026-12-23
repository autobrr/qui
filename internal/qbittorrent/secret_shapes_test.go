// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/secrets"
)

const (
	shapeTestPasskey = "made-up-key"
	shapeTestSibling = "sibling-key-77"
	shapeTestTracker = "https://tracker.example.invalid/" + shapeTestPasskey + "/announce"
	shapeTestOrigin  = "https://tracker.example.invalid"
	shapeTestSecond  = "udp://second.example.invalid:1337/announce?passkey=" + shapeTestSibling
	shapeTestSeed    = "https://seed.example.invalid/" + shapeTestPasskey + "/file"
	shapeTestZoned   = "http://[fe80::1%25eth0]:8080/" + shapeTestPasskey + "/announce"
	shapeTestZonedAt = "http://[fe80::1%eth0]:8080"
	shapeTestHash    = "cccc3333cccc3333cccc3333cccc3333cccc3333"
)

var shapeTestEncoder = secrets.NewEncoder(SecretShapes()...)

func encodeFor(t *testing.T, a secrets.Audience, v any) string {
	t.Helper()
	out, err := shapeTestEncoder.Marshal(a, v)
	require.NoError(t, err)
	return string(out)
}

func encodingJSON(t *testing.T, v any) string {
	t.Helper()
	out, err := json.Marshal(v)
	require.NoError(t, err)
	return string(out)
}

func TestTrackerShapesGiveTheHiddenFormOfToday(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name         string
		full, hidden any
	}{
		{
			"tracker list, each message without the keys of each tracker of the torrent",
			[]qbt.TorrentTracker{
				{Url: "** [DHT] **", Message: "DHT is working"},
				{Url: shapeTestTracker, Status: qbt.TrackerStatusNotWorking, Message: "key " + shapeTestPasskey + " and " + shapeTestSibling + " unknown, see " + shapeTestSeed},
				{Url: shapeTestSecond, NumSeeds: 3},
			},
			[]qbt.TorrentTracker{
				{Url: "** [DHT] **", Message: "DHT is working"},
				{Url: shapeTestOrigin, Status: qbt.TrackerStatusNotWorking, Message: "key and unknown, see"},
				{Url: "udp://second.example.invalid:1337", NumSeeds: 3},
			},
		},
		{"nil tracker list", []qbt.TorrentTracker(nil), []qbt.TorrentTracker(nil)},
		{"web seed", qbt.WebSeed{URL: shapeTestSeed}, qbt.WebSeed{URL: "https://seed.example.invalid"}},
		{
			"active tracker map",
			ActiveTrackers{"tracker.example.invalid": shapeTestTracker, "second.example.invalid": shapeTestSecond, "bad.example.invalid": "not a link"},
			ActiveTrackers{"tracker.example.invalid": shapeTestOrigin, "second.example.invalid": "udp://second.example.invalid:1337", "bad.example.invalid": ""},
		},
		{"nil active tracker map", ActiveTrackers(nil), ActiveTrackers(nil)},
		{
			"tracker url counts",
			[]TrackerURLCount{
				{URL: shapeTestTracker, Count: 5},
				{URL: shapeTestSecond, Count: 2},
			},
			[]TrackerURLCount{
				{URL: shapeTestOrigin, Count: 5},
				{URL: "udp://second.example.invalid:1337", Count: 2},
			},
		},
		{
			"creation task",
			qbt.TorrentCreationTask{TaskID: "task", SourcePath: "/data/Show.S01", Comment: "Show", Trackers: []string{shapeTestTracker, shapeTestSecond}, URLSeeds: []string{shapeTestSeed}},
			qbt.TorrentCreationTask{TaskID: "task", SourcePath: "/data/Show.S01", Comment: "Show", Trackers: []string{shapeTestOrigin, "udp://second.example.invalid:1337"}, URLSeeds: []string{"https://seed.example.invalid"}},
		},
		{"creation task without links", qbt.TorrentCreationTask{TaskID: "task"}, qbt.TorrentCreationTask{TaskID: "task"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			fullJSON := encodingJSON(t, tc.full)
			require.JSONEq(t, encodingJSON(t, tc.hidden), encodeFor(t, secrets.Audience{}, tc.full))
			require.JSONEq(t, fullJSON, encodeFor(t, secrets.Full(), tc.full))
			require.JSONEq(t, fullJSON, encodingJSON(t, tc.full), "the encoder changes its source")
		})
	}
}

func TestHiddenTrackerURLsComeInAnOrderThatTheirPathsDoNotSet(t *testing.T) {
	t.Parallel()
	const origin, other = "https://tracker.example.invalid", "https://tracker.example.invalid:8443"
	want := encodingJSON(t, []TrackerURLCount{{URL: origin, Count: 2}, {URL: origin, Count: 5}, {URL: other, Count: 1}})
	for _, paths := range [][2]string{{"/a/announce", "/b/announce"}, {"/b/announce", "/a/announce"}} {
		urls := []TrackerURLCount{{URL: origin + paths[0], Count: 2}, {URL: origin + paths[1], Count: 5}, {URL: other + "/c/announce", Count: 1}}
		slices.SortFunc(urls, func(a, b TrackerURLCount) int { return strings.Compare(a.URL, b.URL) })
		full := encodingJSON(t, urls)
		require.JSONEq(t, want, encodeFor(t, secrets.Audience{}, urls))
		require.JSONEq(t, full, encodeFor(t, secrets.Full(), urls), "the editor keeps the order by address")
		require.JSONEq(t, full, encodingJSON(t, urls), "the encoder changes its source")
	}
	require.JSONEq(t, "[]", encodeFor(t, secrets.Audience{}, []TrackerURLCount{}))
}

func TestTorrentListResponseHidesItsRowsOnce(t *testing.T) {
	t.Parallel()
	client := newRuleTestClient(t, 1, map[string]any{
		"torrents": map[string]any{
			shapeTestHash: map[string]any{
				"name": "C", "state": "stalledUP", "progress": 1, "tracker": shapeTestZoned,
				"trackers": []map[string]any{{"url": shapeTestZoned, "msg": "key " + shapeTestPasskey + " unknown"}},
			},
		},
	})
	sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)

	listed, err := sm.ListTorrents(t.Context(), TorrentListView{InstanceID: 1})
	require.NoError(t, err)
	require.Len(t, listed.Torrents, 1)
	require.Len(t, listed.Torrents[0].Trackers, 1)
	out := encodeFor(t, secrets.Audience{}, listed)
	require.NotContains(t, out, shapeTestPasskey)
	require.Contains(t, out, `"trackers":[{"url":"`+shapeTestZonedAt+`"`)

	planted := func() *qbt.Torrent {
		return &qbt.Torrent{
			Hash: shapeTestHash, Tracker: shapeTestZoned, MagnetURI: "magnet:?xt=urn:btih:" + shapeTestHash + "&tr=" + shapeTestZoned,
			Trackers: []qbt.TorrentTracker{{Url: shapeTestZoned, Message: "key " + shapeTestPasskey + " unknown"}},
		}
	}
	built := &TorrentResponse{
		Torrents:              []TorrentView{{Torrent: planted()}},
		CrossInstanceTorrents: []CrossInstanceTorrentView{{TorrentView: &TorrentView{Torrent: planted()}, InstanceID: 1}},
	}
	out = encodeFor(t, secrets.Audience{}, built)
	require.NotContains(t, out, shapeTestPasskey)
	require.Equal(t, 2, strings.Count(out, `"tracker":"`+shapeTestZonedAt+`"`), out)
	require.Equal(t, 2, strings.Count(out, `"trackers":[{"url":"`+shapeTestZonedAt+`"`), out)
	require.Contains(t, encodeFor(t, secrets.Full(), built), shapeTestZoned)

	torrent := encodeFor(t, secrets.Audience{}, planted())
	require.NotContains(t, torrent, shapeTestPasskey)
	require.Contains(t, torrent, `"magnet_uri":""`)
	require.Contains(t, torrent, `"tracker":"`+shapeTestZonedAt+`"`)
}
