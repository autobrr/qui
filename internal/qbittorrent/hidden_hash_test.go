// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/secrets"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
)

const hiddenLibrarySize = 16

func hiddenLibraryHash(digits string, i int) string {
	return strings.Repeat(string(digits[i]), 40)
}

func hiddenLibrary(digits, announcePath string) map[string]any {
	torrents := map[string]any{}
	for i := range hiddenLibrarySize {
		hash := hiddenLibraryHash(digits, i)
		torrents[hash] = map[string]any{
			"name":        fmt.Sprintf("T%02d", i),
			"state":       "stalledUP",
			"category":    "movies",
			"progress":    1,
			"added_on":    1000 + (7*i)%hiddenLibrarySize,
			"infohash_v1": hash,
			"comment":     fmt.Sprintf("https://tracker.example.invalid/torrents.php?id=12&torrentid=%c%d", digits[i], i),
			"magnet_uri":  "magnet:?xt=urn:btih:" + hash,
			"tracker":     "https://tracker.example.invalid/" + announcePath + "/" + hash[:4] + "/announce",
		}
	}
	return map[string]any{"categories": map[string]any{"movies": map[string]any{"name": "movies"}}, "torrents": torrents}
}

type hiddenLibraries struct {
	sm         *SyncManager
	low, high  int
	lowDigits  string
	highDigits string
}

func newHiddenLibraries(t *testing.T) hiddenLibraries {
	t.Helper()
	store, err := models.NewInstanceStore(testdb.NewMigratedSQLite(t, "qbittorrent-hidden-hash"), make([]byte, 32))
	require.NoError(t, err)
	libraries := hiddenLibraries{lowDigits: "0123456789abcdef", highDigits: "fedcba9876543210"}
	clients := map[int]*Client{}
	for name, digits := range map[string]string{"low": libraries.lowDigits, "high": libraries.highDigits} {
		instance, err := store.Create(t.Context(), name, "http://127.0.0.1:8080", "", "", nil, nil, false, nil)
		require.NoError(t, err)
		clients[instance.ID] = newRuleTestClient(t, instance.ID, hiddenLibrary(digits, name))
		if name == "low" {
			libraries.low = instance.ID
		} else {
			libraries.high = instance.ID
		}
	}
	libraries.sm = NewSyncManager(&ClientPool{instanceStore: store, clients: clients}, nil)
	return libraries
}

func (l hiddenLibraries) names(t *testing.T, instanceID int, view TorrentListView) []string {
	t.Helper()
	view.InstanceID, view.CacheOnly, view.Limit = instanceID, true, hiddenLibrarySize
	resp, err := l.sm.ListTorrents(t.Context(), view)
	require.NoError(t, err)
	names := make([]string, 0, len(resp.Torrents))
	for _, row := range resp.Torrents {
		names = append(names, row.Name)
	}
	return names
}

func TestListTorrentsTestsNoGuessOfAHiddenValueForAReaderWithNoAudience(t *testing.T) {
	t.Parallel()
	libraries := newHiddenLibraries(t)

	for _, tc := range []struct {
		name string
		view TorrentListView
	}{
		{"the path of the announce link", TorrentListView{Filters: FilterOptions{Expr: `Tracker contains "/low/"`}, Sort: "name"}},
		{"the order of the v1 hashes", TorrentListView{Sort: "infohash_v1"}},
		{"the order of the comments", TorrentListView{Sort: "comment"}},
		{"the order of the magnet links", TorrentListView{Sort: "magnet_uri"}},
		{"no sort", TorrentListView{}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			open := tc.view
			open.Audience = secrets.Full()
			require.NotEqual(t, libraries.names(t, libraries.low, open), libraries.names(t, libraries.high, open),
				"a reader with an Audience gets an answer that follows the hidden values, so this guess tests something")

			hidden := tc.view
			hidden.HidesHash = true
			require.Equal(t, libraries.names(t, libraries.low, hidden), libraries.names(t, libraries.high, hidden), "two libraries that differ only in hidden values give a reader with no Audience the same answer")
		})
	}
}

func TestListTorrentsReadsNoPartOfAHashThatASearchHoldsForAReaderWithNoAudience(t *testing.T) {
	t.Parallel()
	libraries := newHiddenLibraries(t)

	search := func(digits string) string { return "t0[|" + hiddenLibraryHash(digits, 3) + "|]*" }
	low := TorrentListView{Search: search(libraries.lowDigits), Sort: "name", Audience: secrets.Full()}
	high := TorrentListView{Search: search(libraries.highDigits), Sort: "name", Audience: secrets.Full()}
	require.NotEqual(t, libraries.names(t, libraries.low, low), libraries.names(t, libraries.high, high),
		"a reader with an Audience gets an answer that follows the digits of the hash, so this search tests something")

	low.Audience, low.HidesHash = secrets.Audience{}, true
	high.Audience, high.HidesHash = secrets.Audience{}, true
	require.Empty(t, libraries.names(t, libraries.low, low))
	require.Empty(t, libraries.names(t, libraries.high, high))
}

func TestListTorrentsBreaksATieInAnOrderThatIsNotTheHashOrder(t *testing.T) {
	t.Parallel()
	libraries := newHiddenLibraries(t)
	byHash := libraries.names(t, libraries.low, TorrentListView{Sort: "hash", Audience: secrets.Full()})
	fromTheEnd := slices.Clone(byHash)
	slices.Reverse(fromTheEnd)

	for _, column := range []string{"category", "tracker", "priority"} {
		t.Run(column, func(t *testing.T) {
			require.Contains(t, [][]string{byHash, fromTheEnd}, libraries.names(t, libraries.low, TorrentListView{Sort: column, Audience: secrets.Full()}), "a reader with an Audience gets equal rows in the order of their hashes")

			hidden := libraries.names(t, libraries.low, TorrentListView{Sort: column, HidesHash: true})
			require.ElementsMatch(t, byHash, hidden)
			require.NotEqual(t, byHash, hidden)
			require.NotEqual(t, fromTheEnd, hidden)
			require.Equal(t, hidden, libraries.names(t, libraries.low, TorrentListView{Sort: column, HidesHash: true}), "the order holds from one page to the next")
		})
	}
}

func TestUnifiedListSortsWithoutTheHashForAReaderWithNoAudience(t *testing.T) {
	t.Parallel()
	libraries := newHiddenLibraries(t)
	rows := func(view TorrentListView) []string {
		view.Unified, view.InstanceIDs, view.CacheOnly, view.Limit = true, []int{libraries.low, libraries.high}, true, 2*hiddenLibrarySize
		resp, err := libraries.sm.ListTorrents(t.Context(), view)
		require.NoError(t, err)
		names := make([]string, 0, len(resp.CrossInstanceTorrents))
		for _, row := range resp.CrossInstanceTorrents {
			names = append(names, fmt.Sprintf("%s on %d", row.Name, row.InstanceID))
		}
		return names
	}
	byName := func(compareHashes func(a, b string) int) []string {
		names := make([]string, 0, 2*hiddenLibrarySize)
		for i := range hiddenLibrarySize {
			first, second := libraries.low, libraries.high
			if compareHashes(hiddenLibraryHash(libraries.lowDigits, i), hiddenLibraryHash(libraries.highDigits, i)) > 0 {
				first, second = second, first
			}
			names = append(names, fmt.Sprintf("T%02d on %d", i, first), fmt.Sprintf("T%02d on %d", i, second))
		}
		return names
	}

	byAge := rows(TorrentListView{Sort: "added_on", HidesHash: true})
	require.Len(t, byAge, 2*hiddenLibrarySize)
	require.NotEqual(t, byAge, rows(TorrentListView{Sort: "hash", Audience: secrets.Full()}), "a reader with an Audience gets the rows in the order of their hashes")
	require.Equal(t, byAge, rows(TorrentListView{Sort: "hash", HidesHash: true}))
	require.Equal(t, byName(strings.Compare), rows(TorrentListView{Sort: "name", Audience: secrets.Full()}), "a reader with an Audience gets equal names in the order of their hashes")
	require.Equal(t, byName(infohash.CompareHidden), rows(TorrentListView{Sort: "name", HidesHash: true}))
	require.Empty(t, rows(TorrentListView{Search: hiddenLibraryHash(libraries.lowDigits, 3)[:12], HidesHash: true}))
	require.Empty(t, rows(TorrentListView{Filters: FilterOptions{Expr: `Hash startsWith "3"`}, HidesHash: true}))
	require.Len(t, rows(TorrentListView{Search: hiddenLibraryHash(libraries.lowDigits, 3), HidesHash: true}), 2, "each library holds the whole hash once")
}

func TestListTorrentsSaysWhyItRefusesAFilterThatReadsAHiddenValue(t *testing.T) {
	t.Parallel()
	libraries := newHiddenLibraries(t)

	hash := `"` + hiddenLibraryHash(libraries.lowDigits, 10) + `"`
	for expression, reason := range map[string]string{
		`Hash startsWith "3"`:          "reads Hash",
		`InfohashV1 in [` + hash + `]`: "reads InfohashV1",
		`InfohashV2 != ""`:             "reads InfohashV2",
		`Comment != ""`:                "reads Comment",
		`MagnetURI != ""`:              "reads MagnetURI",
		`toJSON($env) != ""`:           "reads $env",
	} {
		t.Run(expression, func(t *testing.T) {
			filters := FilterOptions{Expr: expression}
			for _, view := range []TorrentListView{
				{InstanceID: libraries.low, Filters: filters, CacheOnly: true},
				{Unified: true, InstanceIDs: []int{libraries.low, libraries.high}, Filters: filters, CacheOnly: true},
			} {
				view.Audience = secrets.Full()
				open, err := libraries.sm.ListTorrents(t.Context(), view)
				require.NoError(t, err)
				require.Empty(t, open.ExprError, "a reader with an Audience runs this filter")

				view.Audience, view.HidesHash = secrets.Audience{}, true
				hidden, err := libraries.sm.ListTorrents(t.Context(), view)
				require.NoError(t, err)
				require.Contains(t, hidden.ExprError, reason)
				require.Empty(t, hidden.Torrents)
				require.Empty(t, hidden.CrossInstanceTorrents)
			}
		})
	}
}
