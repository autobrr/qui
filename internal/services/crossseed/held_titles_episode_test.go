// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/biglib"
)

func harborEpisodeName(season, episode int) string {
	return fmt.Sprintf("Harbor.Lights.S%02dE%02d.1080p.WEB-DL.H.264-GRP7", season, episode)
}

func harborEpisodeSize(episode int) int64 {
	return 1_000_000_000 + int64(episode)*1_000
}

const harborPackName = "Harbor.Lights.S01.1080p.WEB-DL.H.264-GRP7"

func heldShowSeason() []qbt.Torrent {
	pack := qbt.Torrent{Hash: heldHash('d', 0), InfohashV1: heldHash('d', 0), Name: harborPackName, Size: 6_000_000_000, TotalSize: 6_000_000_000, Progress: 1, Category: "tv", AddedOn: 1}
	torrents := []qbt.Torrent{pack}
	for episode := 1; episode <= 6; episode++ {
		hash := heldHash('d', episode)
		size := harborEpisodeSize(episode)
		torrents = append(torrents, qbt.Torrent{
			Hash: hash, InfohashV1: hash, Name: harborEpisodeName(1, episode),
			Size: size, TotalSize: size, Progress: 1, Category: "tv", AddedOn: 1,
		})
	}
	return torrents
}

func hashesOf(torrents []qbt.Torrent) []string {
	hashes := make([]string, 0, len(torrents))
	for _, torrent := range torrents {
		hashes = append(hashes, torrent.Hash)
	}
	return hashes
}

func TestHeldTitlesGiveAnEpisodeOnlyItsOwnEpisodeOrTheSameSize(t *testing.T) {
	show := heldShowSeason()
	library := serveHeldLibrary(t, append(biglib.Torrents(200), show...), nil)
	rig := newHeldRig(t, library)
	held, _ := rig.heldTitles(t.Context())
	rig.waitReady(held)
	full, _ := rig.fullScan()

	for _, tt := range []struct {
		name       string
		torrent    string
		size       int64
		candidates []string
		matches    bool
	}{
		{name: "held episode", torrent: harborEpisodeName(1, 4), size: harborEpisodeSize(4), candidates: []string{show[0].Hash, show[4].Hash}, matches: true},
		{name: "held episode without a size", torrent: harborEpisodeName(1, 4), candidates: []string{show[0].Hash, show[4].Hash}, matches: true},
		{name: "episode not held", torrent: harborEpisodeName(1, 7), size: harborEpisodeSize(7), candidates: []string{show[0].Hash}},
		{name: "episode not held with the size of a held one", torrent: harborEpisodeName(1, 7), size: harborEpisodeSize(2), candidates: []string{show[0].Hash, show[2].Hash}, matches: true},
		{name: "episode not held without a size", torrent: harborEpisodeName(1, 7), candidates: []string{show[0].Hash}},
		{name: "other season", torrent: harborEpisodeName(2, 4), size: harborEpisodeSize(4) + 500, candidates: []string{show[0].Hash}},
		{name: "season pack", torrent: harborPackName, size: 6_000_000_500, candidates: hashesOf(show), matches: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			found := held.heldTitles.candidates(heldTitlesQuery{announced: held.matcher().readName(tt.torrent), size: tt.size}, []int{1})
			var hashes []string
			for _, torrent := range found[1].held {
				hashes = append(hashes, torrent.Hash)
			}
			require.Equal(t, tt.candidates, slices.Sorted(slices.Values(hashes)))

			fullScan := checkFullScan(t, full, tt.torrent, uint64(tt.size))
			require.Equal(t, fullScan, checkAnnounce(t, held, tt.torrent, uint64(tt.size)))
			require.Equal(t, tt.matches, fullScan.CanCrossSeed)
		})
	}
}
