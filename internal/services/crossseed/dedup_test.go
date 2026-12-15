// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
)

func TestService_deduplicateSourceTorrents_PreservesEpisodesAlongsideSeasonPacks(t *testing.T) {
	svc := testService(t, Parts{})

	seasonPack := qbt.Torrent{
		Hash:    "hash-pack",
		Name:    "Generic.Show.2025.S01.1080p.WEB-DL.DDP5.1.H.264-GEN",
		AddedOn: 2,
	}
	episode := qbt.Torrent{
		Hash:    "hash-episode",
		Name:    "Generic.Show.2025.S01E01.1080p.WEB-DL.DDP5.1.H.264-GEN",
		AddedOn: 1,
	}

	deduped, duplicates := svc.deduplicateSourceTorrents(context.Background(), 1, []*qbt.Torrent{&seasonPack, &episode})
	require.Len(t, deduped, 2, "season pack should not eliminate individual episodes during deduplication")
	require.Empty(t, duplicates)

	kept := make(map[string]struct{})
	for _, torrent := range deduped {
		kept[torrent.Hash] = struct{}{}
	}

	require.Contains(t, kept, seasonPack.Hash)
	require.Contains(t, kept, episode.Hash)

	duplicateEpisodes := []qbt.Torrent{
		{
			Hash:    "hash-newer-episode",
			Name:    episode.Name,
			AddedOn: 10,
		},
		{
			Hash:    "hash-older-episode",
			Name:    episode.Name,
			AddedOn: 5,
		},
	}

	dedupedEpisodes, duplicateMap := svc.deduplicateSourceTorrents(context.Background(), 1, testTorrentRefs(duplicateEpisodes))
	require.Len(t, dedupedEpisodes, 1, "exact episode duplicates should still collapse to the oldest torrent")
	require.Equal(t, "hash-older-episode", dedupedEpisodes[0].Hash)
	require.Contains(t, duplicateMap, "hash-older-episode")
	require.ElementsMatch(t, []string{"hash-newer-episode"}, duplicateMap["hash-older-episode"])
}

func TestService_deduplicateSourceTorrents_PrefersRootFolders(t *testing.T) {
	files := map[string]qbt.TorrentFiles{
		"hash-root": {
			{Name: "Show.S01/Show.S01E01.mkv", Size: 1 << 20},
		},
		"hash-flat": {
			{Name: "Show.S01E01.mkv", Size: 1 << 20},
		},
	}

	svc := testService(t, Parts{
		Sync: &fakeSyncManager{files: files},
	})

	torrents := []qbt.Torrent{
		{Hash: "hash-flat", Name: "Generic.Show.2025.S01E01.1080p.WEB-DL", AddedOn: 1},
		{Hash: "hash-root", Name: "Generic.Show.2025.S01E01.1080p.WEB-DL", AddedOn: 2},
	}

	deduped, _ := svc.deduplicateSourceTorrents(context.Background(), 1, testTorrentRefs(torrents))
	require.Len(t, deduped, 1)
	require.Equal(t, "hash-root", deduped[0].Hash, "prefer torrent with root folder")
}

type countingFilesSyncManager struct {
	fakeSyncManager
	requested []string
}

func (c *countingFilesSyncManager) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	c.requested = append(c.requested, hashes...)
	return c.fakeSyncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
}

func TestService_deduplicateSourceTorrents_FetchesFilesForGroupMembersOnly(t *testing.T) {
	files := map[string]qbt.TorrentFiles{
		"hash-flat":  {{Name: "Show.S01E01.mkv", Size: 1 << 20}},
		"hash-root":  {{Name: "Show.S01/Show.S01E01.mkv", Size: 1 << 20}},
		"hash-other": {{Name: "Other.S01E01.mkv", Size: 1 << 20}},
	}

	sync := &countingFilesSyncManager{files: files}
	svc := testService(t, Parts{
		Sync: sync,
	})

	torrents := []qbt.Torrent{
		{Hash: "hash-flat", Name: "Generic.Show.2025.S01E01.1080p.WEB-DL", AddedOn: 1},
		{Hash: "hash-other", Name: "Second.Show.2024.S03E07.1080p.WEB-DL", AddedOn: 2},
		{Hash: "hash-root", Name: "Generic.Show.2025.S01E01.1080p.WEB-DL", AddedOn: 3},
	}

	deduped, _ := svc.deduplicateSourceTorrents(context.Background(), 1, testTorrentRefs(torrents))
	require.Len(t, deduped, 2)
	require.ElementsMatch(t, []string{"hash-flat", "hash-root"}, sync.requested)
}

func TestService_deduplicateSourceTorrents_SeparatesSeasonsEpisodesAndDates(t *testing.T) {
	svc := testService(t, Parts{})

	const (
		s01e01a = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"
		s01e01b = "b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1"
		s02e01  = "c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2"
		s01e02  = "d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3"
		s01Pack = "e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4e4"
		daily1a = "f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5"
		daily1b = "a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6"
		daily2  = "b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7b7"
	)
	torrents := []qbt.Torrent{
		{Hash: s01e01a, Name: "Harbor.Watch.S01E01.1080p.WEB-DL.H.264-GRP", AddedOn: 1},
		{Hash: s01e01b, Name: "Harbor.Watch.S01E01.1080p.WEB-DL.H.264-GRP", AddedOn: 2},
		{Hash: s02e01, Name: "Harbor.Watch.S02E01.1080p.WEB-DL.H.264-GRP", AddedOn: 3},
		{Hash: s01e02, Name: "Harbor.Watch.S01E02.1080p.WEB-DL.H.264-GRP", AddedOn: 4},
		{Hash: s01Pack, Name: "Harbor.Watch.S01.1080p.WEB-DL.H.264-GRP", AddedOn: 5},
		{Hash: daily1a, Name: "Harbor.Tonight.2025.03.10.1080p.WEB-DL.H.264-GRP", AddedOn: 6},
		{Hash: daily1b, Name: "Harbor.Tonight.2025.03.10.1080p.WEB-DL.H.264-GRP", AddedOn: 7},
		{Hash: daily2, Name: "Harbor.Tonight.2025.03.11.1080p.WEB-DL.H.264-GRP", AddedOn: 8},
	}

	deduped, duplicates := svc.deduplicateSourceTorrents(t.Context(), 1, testTorrentRefs(torrents))
	kept := make([]string, 0, len(deduped))
	for _, tr := range deduped {
		kept = append(kept, tr.Hash)
	}
	require.ElementsMatch(t, []string{s01e01a, s02e01, s01e02, s01Pack, daily1a, daily2}, kept)
	require.Equal(t, map[string][]string{
		s01e01a: {s01e01b},
		daily1a: {daily1b},
	}, duplicates)
}

func TestService_deduplicateSourceTorrents_JoinsCopies(t *testing.T) {
	const (
		first  = "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a"
		second = "2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b"
		third  = "3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c"
	)
	tests := []struct {
		name       string
		names      []string
		duplicates map[string][]string
	}{
		{
			name: "the third torrent matches only the alias of the second",
			names: []string{
				"Harbor.Watch.S01E01.1080p.WEB-DL.H.264-GRP",
				"Harbor.Watch.AKA.Port.Guard.S01E01.1080p.WEB-DL.H.264-GRP",
				"Port.Guard.S01E01.1080p.WEB-DL.H.264-GRP",
			},
			duplicates: map[string][]string{first: {second, third}},
		},
		{
			name: "an episode without a date joins its dated copy",
			names: []string{
				"Harbor.Watch.S01E01.2025.03.10.1080p.WEB-DL.H.264-GRP",
				"Harbor.Watch.S01E01.1080p.WEB-DL.H.264-GRP",
			},
			duplicates: map[string][]string{first: {second}},
		},
		{
			name: "a dated episode joins its copy without a date",
			names: []string{
				"Harbor.Watch.S01E01.1080p.WEB-DL.H.264-GRP",
				"Harbor.Watch.S01E01.2025.03.10.1080p.WEB-DL.H.264-GRP",
			},
			duplicates: map[string][]string{first: {second}},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			hashes := []string{first, second, third}
			torrents := make([]qbt.Torrent, 0, len(tc.names))
			for i, name := range tc.names {
				torrents = append(torrents, qbt.Torrent{Hash: hashes[i], Name: name, AddedOn: int64(i + 1)})
			}
			deduped, duplicates := testService(t, Parts{}).deduplicateSourceTorrents(t.Context(), 1, testTorrentRefs(torrents))
			require.Len(t, deduped, 1)
			require.Equal(t, first, deduped[0].Hash)
			require.Equal(t, tc.duplicates, duplicates)
		})
	}
}
