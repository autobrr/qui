// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"maps"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/infohash"
)

type rootlessSavePathSyncManager struct {
	emptySync
	files        map[string]qbt.TorrentFiles
	props        map[string]*qbt.TorrentProperties
	addedOptions map[string]string
	bulkActions  []string
}

func (m *rootlessSavePathSyncManager) GetTorrentFilesBatch(_ context.Context, _ int, hashes []string, _ qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	result := make(map[string]qbt.TorrentFiles, len(hashes))
	for _, h := range hashes {
		if files, ok := m.files[strings.ToLower(h)]; ok {
			cp := make(qbt.TorrentFiles, len(files))
			copy(cp, files)
			result[h] = cp
		}
	}
	return result, nil
}

func (m *rootlessSavePathSyncManager) GetTorrentProperties(_ context.Context, _ int, hash string) (*qbt.TorrentProperties, error) {
	if props, ok := m.props[strings.ToLower(hash)]; ok {
		cp := *props
		return &cp, nil
	}
	return &qbt.TorrentProperties{SavePath: "/downloads"}, nil
}

func (m *rootlessSavePathSyncManager) AddTorrent(_ context.Context, _ int, _ []byte, options map[string]string) (*qbt.TorrentAddResponse, error) {
	m.addedOptions = make(map[string]string, len(options))
	maps.Copy(m.addedOptions, options)
	return nil, nil
}

func (m *rootlessSavePathSyncManager) BulkAction(_ context.Context, _ int, hashes []string, action string) error {
	for _, hash := range hashes {
		m.bulkActions = append(m.bulkActions, action+":"+hash)
	}
	return nil
}

func (m *rootlessSavePathSyncManager) RecheckAdded(ctx context.Context, instanceID int, hashes []infohash.Hash) error {
	return m.BulkAction(ctx, instanceID, hashStrings(hashes), "recheck")
}

type rootlessSavePathInstanceStore struct {
	instances map[int]*models.Instance
}

func (m *rootlessSavePathInstanceStore) Get(_ context.Context, id int) (*models.Instance, error) {
	if inst, ok := m.instances[id]; ok {
		return inst, nil
	}
	return &models.Instance{
		ID:           id,
		UseHardlinks: false,
	}, nil
}

func (m *rootlessSavePathInstanceStore) List(_ context.Context) ([]*models.Instance, error) {
	result := make([]*models.Instance, 0, len(m.instances))
	for _, inst := range m.instances {
		result = append(result, inst)
	}
	return result, nil
}

func TestProcessCrossSeedCandidate_RootlessContentDirOverridesSavePath(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Show.S01E01.1080p.WEB-DL-GROUP"

	candidateFiles := qbt.TorrentFiles{
		{Name: "Show.S01E01.mkv", Size: 1024},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "Show.S01E01.mkv", Size: 1024},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		Progress:    1.0,
		Category:    "tv",
		AutoManaged: true,
		ContentPath: "/downloads/tv/Show.S01E01/Show.S01E01.mkv",
	}

	sync := &rootlessSavePathSyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: "/downloads/tv"},
		},
	}

	instanceStore := &rootlessSavePathInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {
				ID:           instanceID,
				UseHardlinks: false,
			},
		},
	}

	service := testService(t, Parts{
		Sync:      sync,
		Instances: instanceStore,
	})
	service.settingsSource = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}

	startPaused := true
	req := &CrossSeedRequest{
		StartPaused: &startPaused,
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "Test",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, matchedName, req, service.releaseCache.Parse(matchedName), sourceFiles, nil, nil)
	require.True(t, result.Success)
	require.Equal(t, runresult.Added, result.Status)

	require.NotNil(t, sync.addedOptions)
	require.Equal(t, "false", sync.addedOptions["autoTMM"])
	require.Equal(t, "/downloads/tv/Show.S01E01", sync.addedOptions["savepath"])
	require.Equal(t, "Original", sync.addedOptions["contentLayout"])
}

func TestProcessCrossSeedCandidate_RootlessContentDirOverridesSavePath_MultiFileUsesContentPath(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Show.S01E01.1080p.WEB-DL-GROUP"

	candidateFiles := qbt.TorrentFiles{
		{Name: "Show.S01E01.mkv", Size: 1024},
		{Name: "Show.S01E01.srt", Size: 128},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "Show.S01E01.mkv", Size: 1024},
		{Name: "Show.S01E01.srt", Size: 128},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		Progress:    1.0,
		Category:    "tv",
		AutoManaged: true,
		ContentPath: "/downloads/tv/Show.S01E01",
	}

	sync := &rootlessSavePathSyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: "/downloads/tv"},
		},
	}

	instanceStore := &rootlessSavePathInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {
				ID:           instanceID,
				UseHardlinks: false,
			},
		},
	}

	service := testService(t, Parts{
		Sync:      sync,
		Instances: instanceStore,
	})
	service.settingsSource = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}

	startPaused := true
	req := &CrossSeedRequest{
		StartPaused: &startPaused,
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "Test",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, matchedName, req, service.releaseCache.Parse(matchedName), sourceFiles, nil, nil)
	require.True(t, result.Success)
	require.Equal(t, runresult.Added, result.Status)

	require.NotNil(t, sync.addedOptions)
	require.Equal(t, "false", sync.addedOptions["autoTMM"])
	require.Equal(t, "/downloads/tv/Show.S01E01", sync.addedOptions["savepath"])
	require.Equal(t, "Original", sync.addedOptions["contentLayout"])
}

func TestProcessCrossSeedCandidate_SavePathOverridePinsRootlessFileIntoMatchedFolder(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Movie.2015.LIMITED.1080p.BluRay.x264-GROUP"
	sourceName := "Movie.2015.1080p.BluRay.x264-GROUP.mkv"

	candidateFiles := qbt.TorrentFiles{
		{Name: "Movie.2015.LIMITED.1080p.BluRay.x264-GROUP/Movie.2015.LIMITED.1080p.BluRay.x264-GROUP.mkv", Size: 4096},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "Movie.2015.1080p.BluRay.x264-GROUP.mkv", Size: 4096},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		Progress:    1.0,
		Category:    "movies",
		AutoManaged: true,
		ContentPath: "/data/Movies/Movie.2015.LIMITED.1080p.BluRay.x264-GROUP/Movie.2015.LIMITED.1080p.BluRay.x264-GROUP.mkv",
	}

	sync := &rootlessSavePathSyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: "/data/Movies"},
		},
	}

	instanceStore := &rootlessSavePathInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {
				ID:           instanceID,
				UseHardlinks: false,
			},
		},
	}

	service := testService(t, Parts{
		Sync:      sync,
		Instances: instanceStore,
	})
	service.settingsSource = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}

	startPaused := true
	req := &CrossSeedRequest{
		StartPaused: &startPaused,
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "Test",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, sourceName, req, service.releaseCache.Parse(sourceName), sourceFiles, nil, nil)

	require.NotNil(t, sync.addedOptions)
	require.Equal(t, "false", sync.addedOptions["autoTMM"])
	require.Equal(t, "/data/Movies/Movie.2015.LIMITED.1080p.BluRay.x264-GROUP", sync.addedOptions["savepath"])
	require.Equal(t, "Original", sync.addedOptions["contentLayout"])
}

func TestProcessCrossSeedCandidate_RootlessFileNameMatchUsesSubfolderNoOverride(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Movie.2015.1080p.BluRay.x264-GROUP"
	sourceName := "Movie.2015.1080p.BluRay.x264-GROUP.mkv"

	candidateFiles := qbt.TorrentFiles{
		{Name: "Movie.2015.1080p.BluRay.x264-GROUP/Movie.2015.1080p.BluRay.x264-GROUP.mkv", Size: 4096},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "Movie.2015.1080p.BluRay.x264-GROUP.mkv", Size: 4096},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		Progress:    1.0,
		Category:    "movies",
		AutoManaged: true,
		ContentPath: "/data/Movies/Movie.2015.1080p.BluRay.x264-GROUP/Movie.2015.1080p.BluRay.x264-GROUP.mkv",
	}

	sync := &rootlessSavePathSyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: "/data/Movies"},
		},
	}

	instanceStore := &rootlessSavePathInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {
				ID:           instanceID,
				UseHardlinks: false,
			},
		},
	}

	service := testService(t, Parts{
		Sync:      sync,
		Instances: instanceStore,
	})
	service.settingsSource = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}

	startPaused := true
	req := &CrossSeedRequest{
		StartPaused: &startPaused,
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "Test",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, sourceName, req, service.releaseCache.Parse(sourceName), sourceFiles, nil, nil)
	require.True(t, result.Success)
	require.Equal(t, runresult.Added, result.Status)

	require.NotNil(t, sync.addedOptions)
	require.Equal(t, "true", sync.addedOptions["autoTMM"])
	require.Equal(t, "Subfolder", sync.addedOptions["contentLayout"])
	_, hasSavePath := sync.addedOptions["savepath"]
	if hasSavePath {
		require.Equal(t, "/data/Movies", sync.addedOptions["savepath"])
	}
}

func TestProcessCrossSeedCandidate_RootlessContentDirNoopWhenSavePathMatches(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Show.S01E01.1080p.WEB-DL-GROUP"

	candidateFiles := qbt.TorrentFiles{
		{Name: "Show.S01E01.mkv", Size: 1024},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "Show.S01E01.mkv", Size: 1024},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		Progress:    1.0,
		Category:    "tv",
		AutoManaged: true,
		ContentPath: "/downloads/tv/Show.S01E01/Show.S01E01.mkv",
	}

	sync := &rootlessSavePathSyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: "/downloads/tv/Show.S01E01"},
		},
	}

	instanceStore := &rootlessSavePathInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {
				ID:           instanceID,
				UseHardlinks: false,
			},
		},
	}

	service := testService(t, Parts{
		Sync:      sync,
		Instances: instanceStore,
	})
	service.settingsSource = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}

	startPaused := true
	req := &CrossSeedRequest{
		StartPaused: &startPaused,
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "Test",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, matchedName, req, service.releaseCache.Parse(matchedName), sourceFiles, nil, nil)
	require.True(t, result.Success)
	require.Equal(t, runresult.Added, result.Status)

	require.NotNil(t, sync.addedOptions)
	require.Equal(t, "true", sync.addedOptions["autoTMM"])
	_, hasSavePath := sync.addedOptions["savepath"]
	require.False(t, hasSavePath)
	require.NotContains(t, sync.addedOptions, "useDownloadPath", "autoTMM places the torrent, so qui sends no download path")
	require.Equal(t, "Original", sync.addedOptions["contentLayout"])
}
