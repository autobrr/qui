// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"context"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

type stubTrackerCustomizations []*models.TrackerCustomization

func (s stubTrackerCustomizations) List(context.Context) ([]*models.TrackerCustomization, error) {
	return s, nil
}

func TestSortByIndexUsesOneIndexSlice(t *testing.T) {
	sorted := make([]int, 10_000)
	for i := range sorted {
		sorted[i] = i
	}
	input := slices.Clone(sorted)
	copy(input, []int{2, 0, 1, 3, 5, 4})
	rows := make([]int, len(input))
	allocations := testing.AllocsPerRun(10, func() {
		copy(rows, input)
		sortByIndex(rows, func(i, j int) int { return cmp.Compare(rows[i], rows[j]) })
	})
	require.Equal(t, sorted, rows)
	require.LessOrEqual(t, allocations, 1.0)
}

func TestTrackerSortOrdersSameDomainByTrackerURLBeforeHash(t *testing.T) {
	sm := &SyncManager{}
	torrents := []*qbt.Torrent{
		{Hash: "aaaa", Tracker: "https://tracker.example.invalid/b/announce"},
		{Hash: "bbbb", Tracker: "https://tracker.example.invalid/a/announce"},
	}

	sm.sortTorrents(torrents, "tracker", false, false, nil)

	require.Equal(t, []string{"bbbb", "aaaa"}, []string{torrents[0].Hash, torrents[1].Hash})
}

func TestTopKTorrentsMatchesFullSort(t *testing.T) {
	t.Parallel()

	sm := NewSyncManager(nil, stubTrackerCustomizations{
		{DisplayName: "Zeta Custom", Domains: []string{"tracker.example.invalid"}},
		{DisplayName: "Aardvark Custom", Domains: []string{"other.example.invalid"}},
	})
	base := sortGoldenTorrents()
	base[0].Tracker = "  HTTPS://TRACKER.example.invalid/announce  "
	base[1].Tracker = ""
	base[1].Trackers = []qbt.TorrentTracker{{Url: "https://fallback.example.invalid/announce"}}
	dup := base[2]
	base = append(base, dup)

	byHash := make(map[string]TrackerHealth, len(base))
	for i := range base {
		trackers := sortGoldenTrackers(i % 24)
		if len(trackers) > 0 && trackers[0].Message != "" {
			switch i / 6 % 4 {
			case 1:
				byHash[base[i].Hash] = TrackerHealthUnregistered
			case 2:
				byHash[base[i].Hash] = TrackerHealthDown
			case 3:
				byHash[base[i].Hash] = TrackerHealthError
			}
		}
	}
	health := NewTrackerHealthSnapshot(byHash)

	columns := append(sortGoldenColumns(), "nonexistent_column")
	windows := [][2]int{{0, 0}, {0, 1}, {0, 5}, {3, 9}, {5, 11}, {0, 11}, {8, 4}}

	for _, column := range columns {
		for _, desc := range []bool{false, true} {
			full := torrentRefs(slices.Clone(base))
			sm.sortTorrents(full, column, desc, true, health)

			for _, w := range windows {
				input := torrentRefs(slices.Clone(base))
				origOrder := slices.Clone(input)
				got := sm.topKTorrents(input, column, desc, true, health, w[0], w[1])
				require.Equal(t, origOrder, input, "topKTorrents must not mutate input slice")

				if w[0] >= w[1] {
					require.Nil(t, got, "%s desc=%t [%d:%d]", column, desc, w[0], w[1])
					continue
				}
				want := full[w[0]:w[1]]
				require.Len(t, got, len(want), "%s desc=%t [%d:%d]", column, desc, w[0], w[1])
				for i := range want {
					require.Equal(t, want[i].Hash, got[i].Hash, "%s desc=%t [%d:%d] row %d", column, desc, w[0], w[1], i)
					require.Equal(t, want[i].Name, got[i].Name, "%s desc=%t [%d:%d] row %d", column, desc, w[0], w[1], i)
				}
			}
		}
	}
}

func TestListTorrentsPaginatedMatchesFullSort(t *testing.T) {
	t.Parallel()

	torrents := sortGoldenTorrents()
	client := newListTestClient(t, 1, torrents, sortGoldenTrackers)
	sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)
	sm.refreshTrackerHealthCounts(t.Context(), 1)

	for _, column := range []string{"added_on", "name", "state", "tracker", "size", "ratio", "priority", "eta"} {
		for _, order := range []string{"asc", "desc"} {
			full, err := sm.ListTorrents(t.Context(), TorrentListView{InstanceID: 1, Sort: column, Order: order})
			require.NoError(t, err)

			for _, page := range [][2]int{{0, 5}, {3, 4}, {24, 5}} {
				got, err := sm.ListTorrents(t.Context(), TorrentListView{
					InstanceID: 1,
					Sort:       column,
					Order:      order,
					Offset:     page[0],
					Limit:      page[1],
				})
				require.NoError(t, err)
				require.Equal(t, full.Total, got.Total)
				require.Equal(t, full.Stats, got.Stats)

				start := min(page[0], len(full.Torrents))
				end := min(start+page[1], len(full.Torrents))
				if start == end {
					require.Empty(t, got.Torrents, "%s %s offset=%d limit=%d", column, order, page[0], page[1])
				} else {
					require.Equal(t, full.Torrents[start:end], got.Torrents, "%s %s offset=%d limit=%d", column, order, page[0], page[1])
				}
				require.Equal(t, end < full.Total, got.HasMore)
			}
		}
	}

	groupIDs := make(map[string]uint64, len(torrents))
	for i, tr := range torrents {
		groupIDs[tr.Hash] = uint64(i/2 + 1)
	}
	sm.SetCopyGroups(NewCopyGroups(map[int]map[string]uint64{1: groupIDs}, nil, []int{1}))
	grouped, err := sm.ListTorrents(t.Context(), TorrentListView{
		InstanceID: 1,
		Sort:       "added_on",
		Order:      "desc",
		Limit:      4,
		CopyGroups: true,
	})
	require.NoError(t, err)
	require.Equal(t, len(torrents), grouped.Total)
	require.NotEmpty(t, grouped.Torrents)
}

func TestNameSortFoldsCaseOfEveryName(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("B", 300)
	names := []string{"\u00d6", "Zb", long, "\u00e4", "za", "Ab", "aa"}
	torrents := make([]*qbt.Torrent, len(names))
	for i, name := range names {
		torrents[i] = &qbt.Torrent{Hash: fmt.Sprintf("%040x", i+1), Name: name}
	}

	(&SyncManager{}).sortTorrents(torrents, "name", false, false, nil)

	got := make([]string, len(torrents))
	for i, torrent := range torrents {
		got[i] = torrent.Name
	}
	require.Equal(t, []string{"aa", "Ab", long, "za", "Zb", "\u00e4", "\u00d6"}, got)
}

var torrentSortFields = func() map[string]int {
	typ := reflect.TypeFor[qbt.Torrent]()
	fields := make(map[string]int, typ.NumField())
	for i := range typ.NumField() {
		field := typ.Field(i)
		name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if name == "" || name == "-" {
			continue
		}
		if k := field.Type.Kind(); k == reflect.Int64 || k == reflect.Float64 || k == reflect.Bool || k == reflect.String {
			fields[name] = i
		}
	}
	return fields
}()

func TestTypedFieldGettersCoverAllSortableFields(t *testing.T) {
	t.Parallel()

	require.Contains(t, torrentSortFields, "size", "the field list must hold the sortable json fields")

	special := map[string]struct{}{
		"name":          {},
		"state":         {},
		"tracker":       {},
		"priority":      {},
		"eta":           {},
		"last_activity": {},
		"added_on":      {},
		"completion_on": {},
		"seen_complete": {},
	}
	for field := range torrentSortFields {
		if _, ok := special[field]; ok {
			continue
		}
		_, isInt := torrentInt64Getters[field]
		_, isFloat := torrentFloat64Getters[field]
		_, isBool := torrentBoolGetters[field]
		_, isString := torrentStringGetters[field]
		require.Truef(t, isInt || isFloat || isBool || isString, "sortable field %q must have a direct typed getter", field)
	}
}
