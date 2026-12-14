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
	lowHash := hiddenLibraryHash(libraries.lowDigits, 3)

	for _, tc := range []struct {
		name string
		view TorrentListView
	}{
		{"a search for the start of a hash", TorrentListView{Search: lowHash[:12], Sort: "name"}},
		{"a search for a hash with one digit off", TorrentListView{Search: lowHash[:39], Sort: "name"}},
		{"the first digit of a hash", TorrentListView{Filters: FilterOptions{Expr: `Hash startsWith "3"`}, Sort: "name"}},
		{"a hash below a bound", TorrentListView{Filters: FilterOptions{Expr: `Hash < "8"`}, Sort: "name"}},
		{"a hash by a pattern", TorrentListView{Filters: FilterOptions{Expr: `Hash matches "^[0-7]"`}, Sort: "name"}},
		{"a digit of the v1 hash", TorrentListView{Filters: FilterOptions{Expr: `InfohashV1 contains "33"`}, Sort: "name"}},
		{"a slice of a hash", TorrentListView{Filters: FilterOptions{Expr: `Hash[0:1] == "3"`}, Sort: "name"}},
		{"a hash through the whole torrent", TorrentListView{Filters: FilterOptions{Expr: `$env.Hash startsWith "3"`}, Sort: "name"}},
		{"a hash through the whole torrent as text", TorrentListView{Filters: FilterOptions{Expr: `toJSON($env) contains "33333333"`}, Sort: "name"}},
		{"a hash in a list with half a hash", TorrentListView{Filters: FilterOptions{Expr: `any(["3333", "4444"], Hash startsWith #)`}, Sort: "name"}},
		{"a torrent ID in the comment", TorrentListView{Filters: FilterOptions{Expr: `Comment contains "torrentid=33"`}, Sort: "name"}},
		{"a comment that is not empty", TorrentListView{Filters: FilterOptions{Expr: `Comment contains "torrentid=3"`}, Sort: "name"}},
		{"a comment through the whole torrent as text", TorrentListView{Filters: FilterOptions{Expr: `toJSON($env) contains "torrentid=33"`}, Sort: "name"}},
		{"a hash in the magnet link", TorrentListView{Filters: FilterOptions{Expr: `MagnetURI contains "btih:3"`}, Sort: "name"}},
		{"the path of the announce link", TorrentListView{Filters: FilterOptions{Expr: `Tracker contains "/low/"`}, Sort: "name"}},
		{"the order of the hashes", TorrentListView{Sort: "hash"}},
		{"the order of the hashes from the end", TorrentListView{Sort: "hash", Order: "desc"}},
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

func TestListTorrentsFindsAWholeHashForAReaderWithNoAudience(t *testing.T) {
	t.Parallel()
	libraries := newHiddenLibraries(t)
	hash := hiddenLibraryHash(libraries.lowDigits, 10)

	for _, tc := range []struct {
		name string
		view TorrentListView
		want []string
	}{
		{"a search", TorrentListView{Search: hash}, []string{"T10"}},
		{"a search in upper case", TorrentListView{Search: strings.ToUpper(hash)}, []string{"T10"}},
		{"an equal hash", TorrentListView{Filters: FilterOptions{Expr: `Hash == "` + hash + `"`}}, []string{"T10"}},
		{"an equal hash on the left", TorrentListView{Filters: FilterOptions{Expr: `"` + hash + `" == InfohashV1`}}, []string{"T10"}},
		{"a hash in a list", TorrentListView{Filters: FilterOptions{Expr: `Hash in ["` + hash + `", "` + hiddenLibraryHash(libraries.lowDigits, 11) + `"]`}, Sort: "name"}, []string{"T10", "T11"}},
		{"a hash with other terms", TorrentListView{Filters: FilterOptions{Expr: `Name == "T10" && Hash == "` + hash + `" && Ratio >= 0`}}, []string{"T10"}},
		{"each hash but one", TorrentListView{Filters: FilterOptions{Expr: `Hash != "` + hash + `" && Name >= "T09" && Name <= "T11"`}, Sort: "name"}, []string{"T09", "T11"}},
		{"no hash in the filter", TorrentListView{Filters: FilterOptions{Expr: `Name == "T10"`}}, []string{"T10"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			view := tc.view
			view.HidesHash = true
			require.Equal(t, tc.want, libraries.names(t, libraries.low, view))
		})
	}
}

func TestListTorrentsReadsNoPartOfAHashThatASearchHoldsForAReaderWithNoAudience(t *testing.T) {
	t.Parallel()
	libraries := newHiddenLibraries(t)

	for _, tc := range []struct {
		name, before, after string
	}{
		{"a hash as the letters of a glob", "t0[|", "|]*"},
		{"a hash as the letters of a glob that the search leaves out", "t* -t0[", "]"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			search := func(digits string) string { return tc.before + hiddenLibraryHash(digits, 3) + tc.after }
			low := TorrentListView{Search: search(libraries.lowDigits), Sort: "name", Audience: secrets.Full()}
			high := TorrentListView{Search: search(libraries.highDigits), Sort: "name", Audience: secrets.Full()}
			require.NotEqual(t, libraries.names(t, libraries.low, low), libraries.names(t, libraries.high, high),
				"a reader with an Audience gets an answer that follows the digits of the hash, so this search tests something")

			low.Audience, low.HidesHash = secrets.Audience{}, true
			high.Audience, high.HidesHash = secrets.Audience{}, true
			require.Empty(t, libraries.names(t, libraries.low, low))
			require.Empty(t, libraries.names(t, libraries.high, high))
		})
	}
}

func TestListTorrentsBreaksATieInAnOrderThatIsNotTheHashOrder(t *testing.T) {
	t.Parallel()
	libraries := newHiddenLibraries(t)
	byHash := libraries.names(t, libraries.low, TorrentListView{Sort: "hash", Audience: secrets.Full()})
	fromTheEnd := slices.Clone(byHash)
	slices.Reverse(fromTheEnd)

	for _, column := range []string{"category", "tracker", "progress"} {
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
			names = append(names, row.Name)
		}
		return names
	}

	byAge := rows(TorrentListView{Sort: "added_on", HidesHash: true})
	require.Len(t, byAge, 2*hiddenLibrarySize)
	require.NotEqual(t, byAge, rows(TorrentListView{Sort: "hash", Audience: secrets.Full()}), "a reader with an Audience gets the rows in the order of their hashes")
	require.Equal(t, byAge, rows(TorrentListView{Sort: "hash", HidesHash: true}))
	require.Empty(t, rows(TorrentListView{Search: hiddenLibraryHash(libraries.lowDigits, 3)[:12], HidesHash: true}))
	require.Empty(t, rows(TorrentListView{Filters: FilterOptions{Expr: `Hash startsWith "3"`}, HidesHash: true}))
	require.Len(t, rows(TorrentListView{Search: hiddenLibraryHash(libraries.lowDigits, 3), HidesHash: true}), 2, "each library holds the whole hash once")
}

func TestListTorrentsSaysWhyItRefusesAFilterThatReadsAHiddenValue(t *testing.T) {
	t.Parallel()
	libraries := newHiddenLibraries(t)

	hash := `"` + hiddenLibraryHash(libraries.lowDigits, 10) + `"`
	outOfPlace := "holds a torrent hash in a place that is no comparison"
	for expression, reason := range map[string]string{
		`Hash startsWith "3"`:                                          "a part of an info hash",
		`Hash == InfohashV1`:                                           "a part of an info hash",
		`Hash in ["3333", "4444"]`:                                     "a part of an info hash",
		`len(filter([Hash], true)) > 0`:                                "a part of an info hash",
		`Comment != ""`:                                                "reads Comment",
		`MagnetURI != ""`:                                              "reads MagnetURI",
		`toJSON($env) != ""`:                                           "reads $env",
		`get($env, "Hash") startsWith "3"`:                             "reads $env",
		hash + ` matches "^[0-7]"`:                                     outOfPlace,
		`Name contains ` + hash:                                        outOfPlace,
		`Hash == ` + hash + ` || ` + hash + ` startsWith "3"`:          outOfPlace,
		`Hash == ` + hash + ` + ""`:                                    "a part of an info hash",
		`let h = ` + hash + `; Hash == h`:                              "a part of an info hash",
		`Hash == ` + hash + ` && {` + hash + `: 1}[` + hash + `] == 1`: outOfPlace,
		`Hash == ` + hash + ` && Category in [` + hash + `]`:           outOfPlace,
		`Category == "x` + hash[1:]:                                    outOfPlace,
		`Category == ` + hash[:len(hash)-1] + `0"`:                     outOfPlace,
		`Category == ` + hash + `[0:20]`:                               outOfPlace,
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
