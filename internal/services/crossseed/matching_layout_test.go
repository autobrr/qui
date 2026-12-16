// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/stringutils"
)

func TestGetMatchType_EnforcesLayoutCompatibility(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	localRelease := rls.Release{Title: "Example", Year: 2024}
	newRelease := rls.Release{Title: "Example", Year: 2024}

	mkvFiles := qbt.TorrentFiles{{Name: "Example.2024.1080p.mkv", Size: 4 << 30}}
	archiveFiles := qbt.TorrentFiles{{Name: "Example.part01.rar", Size: 2 << 30}, {Name: "Example.part02.r00", Size: 2 << 30}}

	match := m.getMatchTypeWithReason(&localRelease, &newRelease, mkvFiles, archiveFiles, 0).MatchType
	require.Empty(t, match, "local mkv torrent should not match a new rar-only torrent")

	archiveMatch := m.getMatchTypeWithReason(&localRelease, &newRelease, archiveFiles, archiveFiles, 0).MatchType
	require.NotEmpty(t, archiveMatch, "identical archive layouts should match")

	fileMatch := m.getMatchTypeWithReason(&localRelease, &newRelease, mkvFiles, mkvFiles, 0).MatchType
	require.Equal(t, "exact", fileMatch, "identical file layouts should be exact matches")
}

func TestSelectBestCandidateAddPlan_PrefersLayoutCompatibleTorrent(t *testing.T) {
	t.Parallel()

	add, instanceID := singleAddWithFiles(t, map[string]qbt.TorrentFiles{
		fakeHash("rar"): {{Name: "Example.part01.rar", Size: 2 << 30}, {Name: "Example.part02.r00", Size: 2 << 30}},
		fakeHash("mkv"): {{Name: "Example.2024.1080p.mkv", Size: 4 << 30}},
	})

	sourceRelease := rls.Release{Title: "Example", Year: 2024}
	sourceFiles := qbt.TorrentFiles{{Name: "Example.2024.1080p.mkv", Size: 4 << 30}}

	candidate := CrossSeedCandidate{
		InstanceID: instanceID,
		Torrents: []*qbt.Torrent{
			{Hash: fakeHash("rar"), Name: "Example.RAR.Release", Progress: 1.0},
			{Hash: fakeHash("mkv"), Name: "Example.2024.1080p.GRP", Progress: 1.0},
		},
	}

	filesByHash := batchLoadCandidateFiles(t.Context(), add.syncManager, candidate.InstanceID, candidate.Torrents, qbittorrent.FileListRead{})
	plan, reason := add.selectBestCandidateAddPlan(t.Context(), candidate, &sourceRelease, sourceFiles, filesByHash, 5.0, &CrossSeedRequest{})
	require.NotNil(t, plan, "candidate rejected: %s", reason)
	require.Equal(t, fakeHash("mkv"), plan.torrent.Hash)
	require.Equal(t, "exact", plan.matchType)
	require.Equal(t, filesByHash[fakeHash("mkv")], plan.files)
}

func TestSelectBestCandidateAddPlan_PrefersLayoutCompatibilityBeforeTopLevelFolder(t *testing.T) {
	t.Parallel()

	localFiles := map[string]qbt.TorrentFiles{
		fakeHash("single"): {{Name: "payload.bin", Size: 4 << 30}},
		fakeHash("folder"): {
			{Name: "folder/payload.bin", Size: 4 << 30},
			{Name: "folder/extra.txt", Size: 1 << 20},
		},
	}
	add, instanceID := singleAddWithFiles(t, localFiles)

	sourceRelease := rls.Release{}
	sourceFiles := qbt.TorrentFiles{{Name: "PAYLOAD.bin", Size: 4 << 30}}

	candidate := CrossSeedCandidate{
		InstanceID: instanceID,
		Torrents: []*qbt.Torrent{
			{Hash: fakeHash("single"), Name: "Minimal.Payload", Progress: 1.0},
			{Hash: fakeHash("folder"), Name: "Minimal.Payload", Progress: 1.0},
		},
	}

	localRelease := add.releaseCache.Parse("Minimal.Payload")
	singleMatch := add.matcher().getMatchTypeWithReason(localRelease, &sourceRelease, localFiles[fakeHash("single")], sourceFiles, 0).MatchType
	folderMatch := add.matcher().getMatchTypeWithReason(localRelease, &sourceRelease, localFiles[fakeHash("folder")], sourceFiles, 0).MatchType
	require.Equal(t, singleMatch, folderMatch, "test setup should create identical match priorities")
	require.Equal(t, "size", singleMatch)

	filesByHash := batchLoadCandidateFiles(t.Context(), add.syncManager, candidate.InstanceID, candidate.Torrents, qbittorrent.FileListRead{})
	plan, reason := add.selectBestCandidateAddPlan(t.Context(), candidate, &sourceRelease, sourceFiles, filesByHash, 5.0, &CrossSeedRequest{})
	require.NotNil(t, plan, "candidate rejected: %s", reason)
	require.Equal(t, fakeHash("single"), plan.torrent.Hash, "same-shape rootless layout should win before folder-root tie-breakers")
	require.Equal(t, "size", plan.matchType)
	require.Equal(t, filesByHash[fakeHash("single")], plan.files, "should return rootless file list")
}

func TestSelectBestCandidateAddPlan_FolderIncomingPrefersFolderExisting(t *testing.T) {
	t.Parallel()

	add, instanceID := singleAddWithFiles(t, map[string]qbt.TorrentFiles{
		fakeHash("rootless"): {{Name: "payload.bin", Size: 4 << 30}},
		fakeHash("folder"):   {{Name: "Existing.Release/payload.bin", Size: 4 << 30}},
	})

	sourceRelease := rls.Release{}
	sourceFiles := qbt.TorrentFiles{{Name: "Incoming.Release/PAYLOAD.bin", Size: 4 << 30}}

	candidate := CrossSeedCandidate{
		InstanceID: instanceID,
		Torrents: []*qbt.Torrent{
			{Hash: fakeHash("rootless"), Name: "Payload.Rootless", Progress: 1.0},
			{Hash: fakeHash("folder"), Name: "Payload.Folder", Progress: 1.0},
		},
	}

	filesByHash := batchLoadCandidateFiles(t.Context(), add.syncManager, candidate.InstanceID, candidate.Torrents, qbittorrent.FileListRead{})
	plan, reason := add.selectBestCandidateAddPlan(t.Context(), candidate, &sourceRelease, sourceFiles, filesByHash, 5.0, &CrossSeedRequest{})
	require.NotNil(t, plan, "candidate rejected: %s", reason)
	require.Equal(t, fakeHash("folder"), plan.torrent.Hash)
	require.Equal(t, "size", plan.matchType)
	require.Len(t, plan.files, 1)
	require.Equal(t, "Existing.Release/payload.bin", plan.files[0].Name)
}

func TestSelectBestCandidateAddPlan_FilenameAlignmentBeatsRootFolderAlignment(t *testing.T) {
	t.Parallel()

	add, instanceID := singleAddWithFiles(t, map[string]qbt.TorrentFiles{
		fakeHash("filename"): {{Name: "payload.bin", Size: 4 << 30}},
		fakeHash("folder"):   {{Name: "Existing.Release/PAYLOAD.bin", Size: 4 << 30}},
	})

	sourceRelease := rls.Release{}
	sourceFiles := qbt.TorrentFiles{{Name: "PAYLOAD.bin", Size: 4 << 30}}

	candidate := CrossSeedCandidate{
		InstanceID: instanceID,
		Torrents: []*qbt.Torrent{
			{Hash: fakeHash("folder"), Name: "Payload.Folder", Progress: 1.0},
			{Hash: fakeHash("filename"), Name: "Payload.Rootless", Progress: 1.0},
		},
	}

	filesByHash := batchLoadCandidateFiles(t.Context(), add.syncManager, candidate.InstanceID, candidate.Torrents, qbittorrent.FileListRead{})
	plan, reason := add.selectBestCandidateAddPlan(t.Context(), candidate, &sourceRelease, sourceFiles, filesByHash, 5.0, &CrossSeedRequest{})
	require.NotNil(t, plan, "candidate rejected: %s", reason)
	require.Equal(t, fakeHash("filename"), plan.torrent.Hash)
	require.Equal(t, "size", plan.matchType)
	require.Len(t, plan.files, 1)
	require.Equal(t, "payload.bin", plan.files[0].Name)
}

func TestSelectBestCandidateAddPlan_UploadCXRootlessRegression(t *testing.T) {
	t.Parallel()

	add, instanceID := singleAddWithFiles(t, map[string]qbt.TorrentFiles{
		fakeHash("folder"): {
			{
				Name: "Some.Release.2017.LIMITED.1080p.BluRay.x264-DRONES/Some.Release.2017.1080p.BluRay.x264-DRONES.mkv",
				Size: 7 << 30,
			},
		},
		fakeHash("rootless"): {
			{Name: "Some.Release.2017.1080p.BluRay.x264-DRONES.MKV", Size: 7 << 30},
		},
	})

	torrentName := "Some.Release.2017.1080p.BluRay.x264-DRONES.mkv"
	sourceRelease := add.releaseCache.Parse(torrentName)
	sourceFiles := qbt.TorrentFiles{{Name: torrentName, Size: 7 << 30}}

	candidate := CrossSeedCandidate{
		InstanceID: instanceID,
		Torrents: []*qbt.Torrent{
			{Hash: fakeHash("folder"), Name: "Some.Release.2017.LIMITED.1080p.BluRay.x264-DRONES", Progress: 1.0},
			{Hash: fakeHash("rootless"), Name: "some.release.2017.limited.1080p.bluray.x264-drones.mkv", Progress: 1.0},
		},
	}

	filesByHash := batchLoadCandidateFiles(t.Context(), add.syncManager, candidate.InstanceID, candidate.Torrents, qbittorrent.FileListRead{})
	plan, reason := add.selectBestCandidateAddPlan(t.Context(), candidate, sourceRelease, sourceFiles, filesByHash, 5.0, &CrossSeedRequest{})
	require.NotNil(t, plan, "candidate rejected: %s", reason)
	require.Equal(t, fakeHash("rootless"), plan.torrent.Hash)
	require.Equal(t, "partial-contains", plan.matchType)
	require.Len(t, plan.files, 1)
	require.Equal(t, "Some.Release.2017.1080p.BluRay.x264-DRONES.MKV", plan.files[0].Name)
}

func TestSelectBestCandidateAddPlan_RejectsSeasonPackAgainstEpisodeCandidate(t *testing.T) {
	t.Parallel()

	add, instanceID := singleAddWithFiles(t, map[string]qbt.TorrentFiles{
		fakeHash("ep"): {{Name: "The.Show.S01E01.2160p.WEB-DL-GRP.mkv", Size: 2 << 30}},
	})

	seasonPackName := "The.Show.S01.2160p.WEB-DL-GRP"
	sourceRelease := add.releaseCache.Parse(seasonPackName)
	sourceFiles := qbt.TorrentFiles{
		{Name: "The.Show.S01E01.2160p.WEB-DL-GRP.mkv", Size: 2 << 30},
		{Name: "The.Show.S01E02.2160p.WEB-DL-GRP.mkv", Size: 2 << 30},
	}

	candidate := CrossSeedCandidate{
		InstanceID: instanceID,
		Torrents: []*qbt.Torrent{
			{Hash: fakeHash("ep"), Name: "The.Show.S01E01.2160p.WEB-DL-GRP", Progress: 1.0},
		},
	}

	filesByHash := batchLoadCandidateFiles(t.Context(), add.syncManager, candidate.InstanceID, candidate.Torrents, qbittorrent.FileListRead{})
	plan, rejectReason := add.selectBestCandidateAddPlan(t.Context(), candidate, sourceRelease, sourceFiles, filesByHash, 5.0, &CrossSeedRequest{})
	require.Nil(t, plan)
	require.Equal(t, rejectReasonSeasonPackFromEpisode, rejectReason)
}

func singleAddWithFiles(t *testing.T, files map[string]qbt.TorrentFiles) (*singleAdd, int) {
	t.Helper()
	torrents := make([]qbtstub.Torrent, 0, len(files))
	for hash, list := range files {
		torrents = append(torrents, stubTorrent(hash, hash, list))
	}
	rig := newFilesCacheRig(t, torrents...)
	svc := testService(t, Parts{Sync: rig.sm})
	return &realInjection(svc).singleAdd, rig.instanceID
}

func TestGetMatchTypeFromTitle_FallbackWhenReleaseKeysMissing(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	targetRelease := m.releaseCache.Parse("[TestGroup] Example Show - 1150 (1080p) [ABCDEF01]")
	candidateRelease := m.releaseCache.Parse("[TestGroup] Example Show - 1150 (1080p) [ABCDEF01]")

	candidateFiles := qbt.TorrentFiles{
		{Name: "random_data_file.bin", Size: 1024},
	}

	match := m.getMatchTypeFromTitle(targetRelease, candidateRelease, candidateFiles)
	require.Equal(t, "partial-in-pack", match, "fallback should match the same absolute episode when the files give no release keys")
}

func TestGetMatchTypeFromTitle_NonEpisodicRequiresMatchingReleaseKey(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}

	targetRelease := rls.Release{
		Title: "Movie 2020",
		Year:  2020,
	}

	candidateRelease := rls.Release{
		Title: "Different Movie 2012",
		Year:  2012,
	}

	candidateFiles := qbt.TorrentFiles{
		{Name: "Different.Movie.2012.1080p.BluRay.x264-OTHER.mkv", Size: 4 << 30},
	}

	match := m.getMatchTypeFromTitle(&targetRelease, &candidateRelease, candidateFiles)
	require.Empty(t, match, "non-episodic candidates with mismatched release keys should not match")
}

func TestGetMatchTypeFromTitle_NonEpisodicWithMatchingReleaseKey(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}

	targetRelease := rls.Release{
		Title: "Movie 2020",
		Year:  2020,
	}

	candidateRelease := rls.Release{
		Title: "Another Movie 2020",
		Year:  2020,
	}

	candidateFiles := qbt.TorrentFiles{
		{Name: "Another.Movie.2020.1080p.BluRay.x264-OTHER.mkv", Size: 4 << 30},
	}

	match := m.getMatchTypeFromTitle(&targetRelease, &candidateRelease, candidateFiles)
	require.Equal(t, "partial-in-pack", match, "non-episodic candidates with matching release keys should match")
}

func TestGetMatchTypeFromTitle_GameSceneReleasesWithRARFiles(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}

	targetRelease := rls.Release{
		Title: "Oddsparks An Automation Adventure Coaster Rush",
		Group: "RUNE",
		Type:  rls.Game,
	}

	candidateRelease := rls.Release{
		Title: "Oddsparks An Automation Adventure Coaster Rush",
		Group: "RUNE",
		Type:  rls.Game,
	}

	candidateFiles := qbt.TorrentFiles{
		{Name: "rune-oddsparks.rar", Size: 100 << 20},
		{Name: "rune-oddsparks.r00", Size: 100 << 20},
		{Name: "rune-oddsparks.r01", Size: 100 << 20},
		{Name: "rune-oddsparks.sfv", Size: 1024},
		{Name: "rune-oddsparks.nfo", Size: 4096},
	}

	match := m.getMatchTypeFromTitle(&targetRelease, &candidateRelease, candidateFiles)
	require.Equal(t, "release-match", match, "game scene releases with RAR files should match when titles match")
}

func TestGetMatchType_FileNameFallback(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	localRelease := rls.Release{Title: "Example Show"}
	newRelease := rls.Release{Title: "Example Show"}

	localFiles := qbt.TorrentFiles{
		{Name: "[TestGroup] Example Show - 1150 (1080p) [ABCDEF01].mkv", Size: 1 << 30},
	}
	newFiles := qbt.TorrentFiles{
		{Name: "[TestGroup] Example Show - 1150 (1080p) [ABCDEF01]/[TestGroup] Example Show - 1150 (1080p) [ABCDEF01].mkv", Size: 1 << 30},
	}

	match := m.getMatchTypeWithReason(&localRelease, &newRelease, localFiles, newFiles, 0).MatchType
	require.Equal(t, "size", match, "single-file torrents with matching base names should fallback to size match")
}

func TestGetMatchTypeFromTitle_SeasonlessBatchAgainstSeasonPack(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	const localName = "[KAIJU] Kaiju Squad (BDRip 1080p x264) [dual-audio]"
	episodeFiles := qbt.TorrentFiles{
		{Name: localName + "/[KAIJU] Kaiju Squad - 01 (BDRip 1080p x264).mkv", Size: 1 << 30},
		{Name: localName + "/[KAIJU] Kaiju Squad - 02 (BDRip 1080p x264).mkv", Size: 1 << 30},
	}
	movieFiles := qbt.TorrentFiles{
		{Name: localName + "/[KAIJU] Kaiju Squad (BDRip 1080p x264).mkv", Size: 4 << 30},
	}

	tests := []struct {
		name   string
		target string
		files  qbt.TorrentFiles
		want   string
	}{
		{name: "season 1 pack", target: "Kaiju Squad S01 2003 1080p BluRay x264 FLAC 2.0 Dual Audio-KAIJU", files: episodeFiles, want: "release-match"},
		{name: "season 2 pack", target: "Kaiju Squad S02 2003 1080p BluRay x264 FLAC 2.0 Dual Audio-KAIJU", files: episodeFiles, want: ""},
		{name: "files without episodes", target: "Kaiju Squad S01 2003 1080p BluRay x264 FLAC 2.0 Dual Audio-KAIJU", files: movieFiles, want: ""},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			target := m.releaseCache.Parse(test.target)
			local := m.releaseCache.Parse(localName)
			match := m.getMatchTypeFromTitle(target, local, test.files)
			require.Equal(t, test.want, match)
		})
	}
}

func TestGetMatchTypeFromTitle_SeasonlessBatchRanges(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	const localName = "[GRP] Kaiju Squad - 04 - 06 (1080p)"
	files := qbt.TorrentFiles{
		{Name: localName + "/[GRP] Kaiju Squad - 04 (1080p).mkv", Size: 1 << 30},
		{Name: localName + "/[GRP] Kaiju Squad - 05 (1080p).mkv", Size: 1 << 30},
		{Name: localName + "/[GRP] Kaiju Squad - 06 (1080p).mkv", Size: 1 << 30},
	}

	tests := []struct {
		name   string
		target string
		want   string
	}{
		{name: "same batch", target: localName, want: "release-match"},
		{name: "other batch", target: "[GRP] Kaiju Squad - 01 - 03 (1080p)", want: ""},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			target := m.releaseCache.Parse(test.target)
			local := m.releaseCache.Parse(localName)
			require.Equal(t, test.want, m.getMatchTypeFromTitle(target, local, files))
		})
	}
}
