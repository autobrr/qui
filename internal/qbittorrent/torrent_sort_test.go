package qbittorrent

import (
	"cmp"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"
)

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

	sm.sortTorrents(torrents, "tracker", false, false, nil, false)

	require.Equal(t, []string{"bbbb", "aaaa"}, []string{torrents[0].Hash, torrents[1].Hash})
}
