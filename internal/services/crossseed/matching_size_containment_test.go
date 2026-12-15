// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/stringutils"
)

func newSizeContainmentMatcher() matcher {
	return matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
}

func TestGetMatchTypeWithReason_SizeContainment(t *testing.T) {
	t.Parallel()

	episodeRelease := rls.Release{Title: "Show", Series: 1, Episode: 1}
	packRelease := rls.Release{Title: "Renamed Pack", Series: 1}
	albumRelease := rls.Release{Title: "Artist Album"}
	albumPackRelease := rls.Release{Title: "Renamed Album Pack"}

	episodeFiles := qbt.TorrentFiles{
		{Name: "Show.S01E01.1080p.mkv", Size: 1 << 30},
	}
	renamedPackFiles := qbt.TorrentFiles{
		{Name: "pack/first_renamed.mkv", Size: 1 << 30},
		{Name: "pack/second_renamed.mkv", Size: 2 << 30},
	}

	tests := []struct {
		name         string
		localRelease *rls.Release
		newRelease   *rls.Release
		localFiles   qbt.TorrentFiles
		newFiles     qbt.TorrentFiles
		want         string
	}{
		{
			name:         "new file pairs by size into the local renamed pack",
			localRelease: &packRelease,
			newRelease:   &episodeRelease,
			localFiles:   renamedPackFiles,
			newFiles:     episodeFiles,
			want:         "size-partial-in-pack",
		},
		{
			name:         "new pack contains the local file by size",
			localRelease: &episodeRelease,
			newRelease:   &packRelease,
			localFiles:   episodeFiles,
			newFiles:     renamedPackFiles,
			want:         "size-partial-contains",
		},
		{
			name:         "no local file with a matching size",
			localRelease: &packRelease,
			newRelease:   &episodeRelease,
			localFiles:   renamedPackFiles,
			newFiles:     qbt.TorrentFiles{{Name: "Show.S01E01.1080p.mkv", Size: 4 << 30}},
			want:         "",
		},
		{
			name:         "ambiguous same-size local files reject instead of guessing",
			localRelease: &packRelease,
			newRelease:   &episodeRelease,
			localFiles: qbt.TorrentFiles{
				{Name: "pack/first_renamed.mkv", Size: 1 << 30},
				{Name: "pack/second_renamed.mkv", Size: 1 << 30},
			},
			newFiles: episodeFiles,
			want:     "",
		},
		{
			name:         "same base name breaks the same-size tie",
			localRelease: &albumPackRelease,
			newRelease:   &albumRelease,
			localFiles: qbt.TorrentFiles{
				{Name: "album/intro_song.flac", Size: 1 << 30},
				{Name: "album/other_track.flac", Size: 1 << 30},
				{Name: "album/big_track.flac", Size: 2 << 30},
			},
			newFiles: qbt.TorrentFiles{{Name: "intro_song.flac", Size: 1 << 30}},
			want:     "size-partial-in-pack",
		},
		{
			name:         "containment beats tolerant total-size when counts differ",
			localRelease: &packRelease,
			newRelease:   &episodeRelease,
			localFiles: qbt.TorrentFiles{
				{Name: "pack/first_renamed.mkv", Size: 1 << 30},
				{Name: "pack/short_film.mkv", Size: 40 << 20},
			},
			newFiles: episodeFiles,
			want:     "size-partial-in-pack",
		},
		{
			name:         "full both-side pairing stays a size match",
			localRelease: &packRelease,
			newRelease:   &episodeRelease,
			localFiles:   qbt.TorrentFiles{{Name: "pack/first_renamed.mkv", Size: 1 << 30}},
			newFiles:     episodeFiles,
			want:         "size",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			svc := newSizeContainmentMatcher()
			result := svc.getMatchTypeWithReason(tt.localRelease, tt.newRelease, tt.localFiles, tt.newFiles, 5.0)
			if tt.want == "" {
				require.Empty(t, result.MatchType)
				require.NotEmpty(t, result.Reason)
				return
			}
			require.Equal(t, tt.want, result.MatchType)
		})
	}
}

func TestSelectBestCandidateAddPlan_SizeContainmentAgainstRenamedPack(t *testing.T) {
	t.Parallel()

	add, instanceID := singleAddWithFiles(t, map[string]qbt.TorrentFiles{
		fakeHash("pack"): {
			{Name: "pack/first_renamed.mkv", Size: 1 << 30},
			{Name: "pack/second_renamed.mkv", Size: 2 << 30},
		},
	})

	sourceRelease := rls.Release{Title: "Show", Series: 1, Episode: 1}
	sourceFiles := qbt.TorrentFiles{{Name: "Show.S01E01.1080p.mkv", Size: 1 << 30}}

	candidate := CrossSeedCandidate{
		Torrents: []*qbt.Torrent{
			{Hash: fakeHash("pack"), Name: "Show.S01.1080p.WEB-DL", Progress: 1.0},
		},
	}

	filesByHash := batchLoadCandidateFiles(t.Context(), add.syncManager, instanceID, candidate.Torrents, qbittorrent.FileListRead{})
	require.NotEmpty(t, filesByHash)

	plan, rejectReason := add.selectBestCandidateAddPlan(
		t.Context(), candidate, &sourceRelease, sourceFiles, filesByHash, 5.0, &CrossSeedRequest{},
	)
	require.NotNil(t, plan, "expected a match, got reject reason: %s", rejectReason)
	require.Equal(t, fakeHash("pack"), plan.torrent.Hash)
	require.Equal(t, filesByHash[fakeHash("pack")], plan.files)
	require.Equal(t, "size-partial-in-pack", plan.matchType)
}

func TestGetMatchTypeFromTitle_RenamedPackFallback(t *testing.T) {
	t.Parallel()

	episode := rls.Release{Title: "Show", Series: 1, Episode: 2}
	pack := rls.Release{Title: "Show", Series: 1}
	otherSeasonPack := rls.Release{Title: "Show", Series: 3}

	renamedFiles := qbt.TorrentFiles{
		{Name: "pack/first_video.mkv", Size: 1 << 30},
		{Name: "pack/second_video.mkv", Size: 2 << 30},
	}
	wellNamedFiles := qbt.TorrentFiles{
		{Name: "pack/Show.S01E01.mkv", Size: 1 << 30},
		{Name: "pack/Show.S01E03.mkv", Size: 2 << 30},
	}

	svc := newSizeContainmentMatcher()

	got := svc.getMatchTypeFromTitle(&episode, &pack, renamedFiles)
	require.Equal(t, "release-match", got, "renamed same-season pack must pass discovery for the file-level matcher")

	got = svc.getMatchTypeFromTitle(&episode, &pack, wellNamedFiles)
	require.Empty(t, got, "well-named pack without the target episode must still reject at discovery")

	got = svc.getMatchTypeFromTitle(&episode, &otherSeasonPack, renamedFiles)
	require.Empty(t, got, "renamed pack from another season must not pass")
}

func TestMatchTypePriority_SizeContainmentRanksBelowSize(t *testing.T) {
	t.Parallel()

	require.Greater(t, matchTypePriority("size"), matchTypePriority("size-partial-in-pack"))
	require.Greater(t, matchTypePriority("size-partial-in-pack"), matchTypePriority("size-partial-contains"))
	require.Positive(t, matchTypePriority("size-partial-contains"))
	require.Greater(t, matchTypePriority("partial-contains"), matchTypePriority("size"))
}
