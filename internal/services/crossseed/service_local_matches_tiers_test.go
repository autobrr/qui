// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

const (
	tierSourceHash    = "1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa"
	tierCandidateHash = "2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb"
	tierSourceName    = "Lantern.Bay.2023.1080p.BluRay.x264-GRP"
	tierMovieFile     = "Lantern.Bay.2023.1080p.BluRay.x264-GRP.mkv"
)

type tierSyncManager struct {
	localMatchSyncManager
	source      qbt.Torrent
	candidates  map[int][]qbittorrent.CrossInstanceTorrentView
	failHashes  map[string]bool
	goneHashes  map[string]bool
	snapshotErr error
}

func (m *tierSyncManager) GetCachedInstanceTorrents(_ context.Context, instanceID int) ([]qbittorrent.CrossInstanceTorrentView, error) {
	views := m.candidates[instanceID]
	if instanceID == 1 && m.source.Hash != "" {
		source := m.source
		views = append([]qbittorrent.CrossInstanceTorrentView{{TorrentView: &qbittorrent.TorrentView{Torrent: &source}, InstanceID: 1}}, views...)
	}
	return views, m.snapshotErr
}

func (m *tierSyncManager) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	for _, h := range hashes {
		if m.failHashes[h] {
			return nil, errors.New("qbittorrent unavailable")
		}
		if m.goneHashes[h] {
			return nil, fmt.Errorf("files of %s: %w", h, qbt.ErrTorrentNotFound)
		}
	}
	return m.localMatchSyncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
}

func tierCandidate(instanceID int, name, savePath, contentPath string) qbittorrent.CrossInstanceTorrentView {
	return qbittorrent.CrossInstanceTorrentView{
		TorrentView: &qbittorrent.TorrentView{
			Torrent: &qbt.Torrent{
				Hash:        tierCandidateHash,
				Name:        name,
				SavePath:    savePath,
				ContentPath: contentPath,
			},
		},
		InstanceID: instanceID,
	}
}

func tierService(tb testing.TB, sm *tierSyncManager) *Service {
	return testService(tb, Parts{
		Instances: newOrderedInstanceStore(
			&models.Instance{ID: 1, Name: "one", IsActive: true},
			&models.Instance{ID: 2, Name: "two", IsActive: true},
		),
		Sync: sm,
	})
}

func withSize(torrent qbt.Torrent, size int64) qbt.Torrent {
	torrent.Size = size
	return torrent
}

func tierSingleFileSource() qbt.Torrent {
	return qbt.Torrent{
		Hash:        tierSourceHash,
		Name:        tierSourceName,
		SavePath:    "/data/movies",
		ContentPath: "/data/movies/" + tierMovieFile,
	}
}

func findTier(t *testing.T, sm *tierSyncManager) []LocalMatch {
	t.Helper()
	response, err := tierService(t, sm).FindCrossSeeds(t.Context(), 1, mustParseHash(t, tierSourceHash))
	require.NoError(t, err)
	return response.Matches
}

func requireTier(t *testing.T, matches []LocalMatch, want string) {
	t.Helper()
	if want == "" {
		require.Empty(t, matches)
		return
	}
	require.Len(t, matches, 1)
	require.Equal(t, want, matches[0].MatchType)
}

func TestFindCrossSeeds_Tiers(t *testing.T) {
	sourceFiles := qbt.TorrentFiles{{Name: tierMovieFile, Size: 1000}}
	withNfo := qbt.TorrentFiles{{Name: tierMovieFile, Size: 1000}, {Name: "Lantern.Bay.2023.1080p.BluRay.x264-GRP.nfo", Size: 3}}
	const releaseName = "Lantern Bay 2023 1080p BluRay x264-GRP"

	tests := []struct {
		name           string
		source         qbt.Torrent
		sourceFiles    qbt.TorrentFiles
		candidate      qbittorrent.CrossInstanceTorrentView
		candidateFiles qbt.TorrentFiles
		want           string
	}{
		{
			name:           "same folder with an nfo and no subfolder shares the mkv",
			source:         tierSingleFileSource(),
			sourceFiles:    sourceFiles,
			candidate:      tierCandidate(1, releaseName, "/data/movies", "/data/movies"),
			candidateFiles: withNfo,
			want:           matchTypeContentPath,
		},
		{
			name:           "different name at the same content path shares the mkv",
			source:         tierSingleFileSource(),
			sourceFiles:    sourceFiles,
			candidate:      tierCandidate(1, "Harbor.Lights.2021.720p.WEB.h264-OTHER", "/data/movies", "/data/movies/"+tierMovieFile),
			candidateFiles: sourceFiles,
			want:           matchTypeContentPath,
		},
		{
			name: "subfolder layout shares the mkv",
			source: qbt.Torrent{
				Hash:        tierSourceHash,
				Name:        tierSourceName,
				SavePath:    "/data/movies/Lantern.Bay",
				ContentPath: "/data/movies/Lantern.Bay/" + tierMovieFile,
			},
			sourceFiles: sourceFiles,
			candidate:   tierCandidate(1, releaseName, "/data/movies", "/data/movies/Lantern.Bay"),
			candidateFiles: qbt.TorrentFiles{
				{Name: "Lantern.Bay/" + tierMovieFile, Size: 1000},
				{Name: "Lantern.Bay/Lantern.Bay.nfo", Size: 3},
			},
			want: matchTypeContentPath,
		},
		{
			name: "episode inside the folder of its season pack shares the file",
			source: qbt.Torrent{
				Hash:        tierSourceHash,
				Name:        "Harbor.Watch.S02E01.1080p.WEB.h264-GRP",
				SavePath:    "/data/tv/Harbor.Watch.S02",
				ContentPath: "/data/tv/Harbor.Watch.S02/Harbor.Watch.S02E01.mkv",
			},
			sourceFiles: qbt.TorrentFiles{{Name: "Harbor.Watch.S02E01.mkv", Size: 1000}},
			candidate:   tierCandidate(1, "Harbor.Watch.S02.1080p.WEB.h264-GRP", "/data/tv", "/data/tv/Harbor.Watch.S02"),
			candidateFiles: qbt.TorrentFiles{
				{Name: "Harbor.Watch.S02/Harbor.Watch.S02E01.mkv", Size: 1000},
				{Name: "Harbor.Watch.S02/Harbor.Watch.S02E02.mkv", Size: 1000},
			},
			want: matchTypeContentPath,
		},
		{
			name: "season pack shares the file of an episode inside its folder",
			source: qbt.Torrent{
				Hash:        tierSourceHash,
				Name:        "Harbor.Watch.S02.1080p.WEB.h264-GRP",
				SavePath:    "/data/tv",
				ContentPath: "/data/tv/Harbor.Watch.S02",
			},
			sourceFiles: qbt.TorrentFiles{
				{Name: "Harbor.Watch.S02/Harbor.Watch.S02E01.mkv", Size: 1000},
				{Name: "Harbor.Watch.S02/Harbor.Watch.S02E02.mkv", Size: 1000},
			},
			candidate:      tierCandidate(1, "Harbor.Watch.S02E01.1080p.WEB.h264-GRP", "/data/tv/Harbor.Watch.S02", "/data/tv/Harbor.Watch.S02/Harbor.Watch.S02E01.mkv"),
			candidateFiles: qbt.TorrentFiles{{Name: "Harbor.Watch.S02E01.mkv", Size: 1000}},
			want:           matchTypeContentPath,
		},
		{
			name:           "same paths on another instance are a separate copy",
			source:         tierSingleFileSource(),
			sourceFiles:    sourceFiles,
			candidate:      tierCandidate(2, releaseName, "/data/movies", "/data/movies"),
			candidateFiles: withNfo,
			want:           matchTypeRelease,
		},
		{
			name:           "name match with a different file size is not a cross-seed",
			source:         tierSingleFileSource(),
			sourceFiles:    sourceFiles,
			candidate:      tierCandidate(1, tierSourceName, "/data/other", "/data/other/"+tierMovieFile),
			candidateFiles: qbt.TorrentFiles{{Name: tierMovieFile, Size: 1001}},
			want:           "",
		},
		{
			name:        "name match with an extra srt is a Name copy",
			source:      tierSingleFileSource(),
			sourceFiles: sourceFiles,
			candidate:   tierCandidate(1, tierSourceName, "/data/other", "/data/other/"+tierSourceName),
			candidateFiles: qbt.TorrentFiles{
				{Name: tierSourceName + "/" + tierMovieFile, Size: 1000},
				{Name: tierSourceName + "/English.srt", Size: 50},
			},
			want: matchTypeName,
		},
		{
			name:        "retitled upload with paired sizes is a Release copy",
			source:      withSize(tierSingleFileSource(), 1000),
			sourceFiles: sourceFiles,
			candidate: func() qbittorrent.CrossInstanceTorrentView {
				candidate := tierCandidate(1, "cdn-lanternbay.2023.1080p.bluray.x264.mkv", "/data/cross", "/data/cross/cdn-lanternbay.2023.1080p.bluray.x264.mkv")
				candidate.Size = 1000
				return candidate
			}(),
			candidateFiles: qbt.TorrentFiles{{Name: "cdn-lanternbay.2023.1080p.bluray.x264.mkv", Size: 1000}},
			want:           matchTypeRelease,
		},
		{
			name:           "retitled upload with a size off by one is not a cross-seed",
			source:         tierSingleFileSource(),
			sourceFiles:    sourceFiles,
			candidate:      tierCandidate(1, "cdn-lanternbay.2023.1080p.bluray.x264.mkv", "/data/cross", "/data/cross/cdn-lanternbay.2023.1080p.bluray.x264.mkv"),
			candidateFiles: qbt.TorrentFiles{{Name: "cdn-lanternbay.2023.1080p.bluray.x264.mkv", Size: 999}},
			want:           "",
		},
		{
			name:   "copy with another codec tag and a deselected nfo pairs by the full torrent size",
			source: qbt.Torrent{Hash: tierSourceHash, Name: tierSourceName, SavePath: "/data/movies", ContentPath: "/data/movies/" + tierSourceName, Size: 1001, TotalSize: 1001},
			sourceFiles: qbt.TorrentFiles{
				{Name: tierSourceName + "/" + tierMovieFile, Size: 1000},
				{Name: tierSourceName + "/a.nfo", Size: 1},
			},
			candidate: func() qbittorrent.CrossInstanceTorrentView {
				candidate := tierCandidate(1, "Lantern.Bay.2023.1080p.BluRay.x265-GRP", "/data/cross", "/data/cross/Lantern.Bay.2023.1080p.BluRay.x265-GRP")
				candidate.Size, candidate.TotalSize = 1000, 1001
				return candidate
			}(),
			candidateFiles: qbt.TorrentFiles{
				{Name: "Lantern.Bay.2023.1080p.BluRay.x265-GRP/Lantern.Bay.2023.1080p.BluRay.x265-GRP.mkv", Size: 1000},
				{Name: "Lantern.Bay.2023.1080p.BluRay.x265-GRP/a.nfo", Size: 1},
			},
			want: matchTypeRelease,
		},
		{
			name:        "unrelated torrent in an ambiguous shared folder is not a cross-seed",
			source:      qbt.Torrent{Hash: tierSourceHash, Name: tierSourceName, SavePath: "/data/flat", ContentPath: "/data/flat"},
			sourceFiles: qbt.TorrentFiles{{Name: tierMovieFile, Size: 1000}, {Name: "a.nfo", Size: 1}},
			candidate:   tierCandidate(1, "Harbor.Lights.2021.720p.WEB.h264-OTHER", "/data/flat", "/data/flat"),
			candidateFiles: qbt.TorrentFiles{
				{Name: "Harbor.Lights.2021.720p.WEB.h264-OTHER.mkv", Size: 500},
				{Name: "b.nfo", Size: 1},
			},
			want: "",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			sm := &tierSyncManager{
				files: map[string]qbt.TorrentFiles{
					tierSourceHash:    tc.sourceFiles,
					tierCandidateHash: tc.candidateFiles,
				},
				source:     tc.source,
				candidates: map[int][]qbittorrent.CrossInstanceTorrentView{tc.candidate.InstanceID: {tc.candidate}},
			}
			requireTier(t, findTier(t, sm), tc.want)
		})
	}
}

func TestFindCrossSeeds_HardlinkWithExtraFile(t *testing.T) {
	sourceDir, candidateDir := writeHardlinkFixture(t, tierMovieFile, true)
	source := qbt.Torrent{
		Hash:        tierSourceHash,
		Name:        tierSourceName,
		SavePath:    sourceDir,
		ContentPath: filepath.Join(sourceDir, tierMovieFile),
	}
	candidate := tierCandidate(1, tierSourceName, candidateDir, candidateDir)
	sm := &tierSyncManager{
		files: map[string]qbt.TorrentFiles{
			tierSourceHash: {{Name: tierMovieFile, Size: 4}},
			tierCandidateHash: {
				{Name: tierMovieFile, Size: 4},
				{Name: "Lantern.Bay.2023.1080p.BluRay.x264-GRP.nfo", Size: 3},
				{Name: "Disc.Menu.m2ts", Size: 9},
			},
		},
		source:     source,
		candidates: map[int][]qbittorrent.CrossInstanceTorrentView{1: {candidate}},
	}
	svc := hardlinkTestService(t, nil)
	svc.instanceStore = newOrderedInstanceStore(&models.Instance{ID: 1, Name: "local", IsActive: true, HasLocalFilesystemAccess: true})
	svc.syncManager = sm

	response, err := svc.FindCrossSeeds(t.Context(), 1, mustParseHash(t, tierSourceHash))
	require.NoError(t, err)
	requireTier(t, response.Matches, matchTypeHardlink)
}

func TestFindCrossSeeds_CrossInstancePathOnlyFetchFailure(t *testing.T) {
	for _, candidatePath := range []string{"/data/movies", "/data/movies/" + tierMovieFile, "/data/movies/" + tierMovieFile + "/extra.mkv"} {
		t.Run(candidatePath, func(t *testing.T) {
			sm := &tierSyncManager{
				files: map[string]qbt.TorrentFiles{
					tierSourceHash: {{Name: tierMovieFile, Size: 1000}},
				},
				source: tierSingleFileSource(),
				candidates: map[int][]qbittorrent.CrossInstanceTorrentView{2: {
					tierCandidate(2, "Harbor.Lights.2021.720p.WEB.h264-OTHER", "/data/movies", candidatePath),
				}},
				failHashes: map[string]bool{tierCandidateHash: true},
			}
			require.Empty(t, findTier(t, sm))
		})
	}
}

func TestFindCrossSeeds_CandidateFetchFailure(t *testing.T) {
	sm := &tierSyncManager{
		files: map[string]qbt.TorrentFiles{
			tierSourceHash: {{Name: tierMovieFile, Size: 1000}},
		},
		source:     tierSingleFileSource(),
		candidates: map[int][]qbittorrent.CrossInstanceTorrentView{1: {tierCandidate(1, tierSourceName, "/data/other", "/data/other/"+tierMovieFile)}},
		failHashes: map[string]bool{tierCandidateHash: true},
	}

	_, err := tierService(t, sm).FindCrossSeeds(t.Context(), 1, mustParseHash(t, tierSourceHash))
	require.ErrorContains(t, err, "read the file list of torrent "+tierCandidateHash)
}
