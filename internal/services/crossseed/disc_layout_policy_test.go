// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	internalqb "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/stringutils"
)

type discPolicySyncManager struct {
	emptySync
	files           map[string]qbt.TorrentFiles
	props           map[string]*qbt.TorrentProperties
	addedOptions    map[string]string
	bulkActions     []string
	matchedTorrent  *qbt.Torrent
	renameFolderErr error
}

func (m *discPolicySyncManager) GetTorrentRefs(_ context.Context, _ int, filter internalqb.TorrentRefFilter) ([]*qbt.Torrent, error) {
	if len(filter.Hashes) > 0 {
		torrents := make([]qbt.Torrent, 0, len(filter.Hashes))
		for _, hash := range filter.Hashes {
			if m.matchedTorrent != nil && hash.Is(m.matchedTorrent.Hash) {
				torrents = append(torrents, *m.matchedTorrent)
			} else {
				torrents = append(torrents, qbt.Torrent{Hash: hash.String()})
			}
		}
		return testTorrentRefs(torrents), nil
	}
	if m.matchedTorrent != nil {
		return testTorrentRefs([]qbt.Torrent{*m.matchedTorrent}), nil
	}
	return testTorrentRefs([]qbt.Torrent{{Hash: "dummy"}}), nil
}

func (m *discPolicySyncManager) GetTorrentFilesBatch(_ context.Context, _ int, hashes []string) (map[string]qbt.TorrentFiles, error) {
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

func (*discPolicySyncManager) ExportTorrent(context.Context, int, string) ([]byte, string, string, error) {
	return nil, "", "", errors.New("not implemented")
}

func (*discPolicySyncManager) HasTorrentByAnyHash(context.Context, int, []infohash.Hash) (*qbt.Torrent, bool, error) {
	return nil, false, nil
}

func (m *discPolicySyncManager) GetTorrentProperties(_ context.Context, _ int, hash string) (*qbt.TorrentProperties, error) {
	if props, ok := m.props[strings.ToLower(hash)]; ok {
		cp := *props
		return &cp, nil
	}
	return &qbt.TorrentProperties{SavePath: "/downloads"}, nil
}

func (*discPolicySyncManager) GetAppPreferences(context.Context, int) (qbt.AppPreferences, error) {
	return qbt.AppPreferences{TorrentContentLayout: "Original"}, nil
}

func (m *discPolicySyncManager) AddTorrent(_ context.Context, _ int, _ []byte, options map[string]string) (*qbt.TorrentAddResponse, error) {
	m.addedOptions = make(map[string]string, len(options))
	maps.Copy(m.addedOptions, options)
	return nil, nil
}

func (m *discPolicySyncManager) BulkAction(_ context.Context, _ int, hashes []string, action string) error {
	for _, h := range hashes {
		m.bulkActions = append(m.bulkActions, action+":"+h)
	}
	return nil
}

func (*discPolicySyncManager) SetTags(context.Context, int, []string, string) error {
	return nil
}

func (*discPolicySyncManager) GetCachedInstanceTorrents(context.Context, int) ([]internalqb.CrossInstanceTorrentView, error) {
	return nil, nil
}

func (*discPolicySyncManager) ExtractDomainFromURL(string) string {
	return ""
}

func (*discPolicySyncManager) GetSyncOwner(context.Context, int) (*syncowner.Owner, error) {
	return nil, nil
}

func (*discPolicySyncManager) RenameTorrent(context.Context, int, string, string) error {
	return nil
}

func (m *discPolicySyncManager) RenameTorrentFile(_ context.Context, _ int, hash, oldPath, newPath string) error {
	for i, file := range m.files[hash] {
		if file.Name == oldPath {
			m.files[hash][i].Name = newPath
		}
	}
	return nil
}

func (m *discPolicySyncManager) RenameTorrentFolder(_ context.Context, _ int, hash, oldPath, newPath string) error {
	if m.renameFolderErr != nil {
		return m.renameFolderErr
	}
	for i, file := range m.files[hash] {
		if suffix, ok := strings.CutPrefix(file.Name, oldPath+"/"); ok {
			m.files[hash][i].Name = newPath + "/" + suffix
		}
	}
	return nil
}

func (*discPolicySyncManager) GetCategories(context.Context, int) (map[string]qbt.Category, error) {
	return map[string]qbt.Category{}, nil
}

func (*discPolicySyncManager) CreateCategory(context.Context, int, string, string) error {
	return nil
}

type discPolicyInstanceStore struct {
	instances map[int]*models.Instance
}

func TestTitleRescueForcesPausedFullRecheck(t *testing.T) {
	t.Parallel()

	const (
		instanceID  = 1
		matchedHash = "matchedhash"
		newHash     = "feedfacefeedfacefeedfacefeedfacefeedface"
		matchedName = "Original.Show.S01E01.1080p.WEB-DL.H.264-GROUP"
		newName     = "Renamed.Show.S01E01.1080p.WEB-DL.H.264-GROUP"
	)
	candidateFiles := qbt.TorrentFiles{{Name: matchedName + "/old-name.mkv", Size: 1_000_000_000}}
	sourceFiles := qbt.TorrentFiles{{Name: newName + "/new-name.mkv", Size: 1_000_000_000}}
	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		ContentPath: "/downloads/" + matchedName,
		Progress:    1,
		Size:        1_000_000_000,
	}
	mockSync := &discPolicySyncManager{
		files: map[string]qbt.TorrentFiles{matchedHash: candidateFiles, newHash: slices.Clone(sourceFiles)},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: "/downloads"},
		},
		matchedTorrent: &matchedTorrent,
	}
	service := &Service{
		syncManager:      mockSync,
		instanceStore:    &discPolicyInstanceStore{instances: map[int]*models.Instance{instanceID: {ID: instanceID}}},
		stringNormalizer: stringutils.NewDefaultNormalizer(),
		releaseCache:     NewReleaseCache(),
		automationSettingsLoader: func(context.Context) (*models.CrossSeedAutomationSettings, error) {
			return models.DefaultCrossSeedAutomationSettings(), nil
		},
	}
	synctest.Test(t, func(t *testing.T) {
		script := startSettleScript(t, service, verifyScript(newHash)...)
		startPaused := false
		withAdder(service)
		result := service.processCrossSeedCandidate(
			context.Background(),
			CrossSeedCandidate{
				InstanceID: instanceID, InstanceName: "main", Torrents: []*qbt.Torrent{&matchedTorrent}, titleRescue: true,
			},
			[]byte("torrent"),
			mustParseHash(t, newHash),
			infohash.Hash{},
			newName,
			&CrossSeedRequest{StartPaused: &startPaused},
			service.releaseCache.Parse(newName),
			sourceFiles,
			nil, nil,
		)

		require.True(t, result.Success, result.Message)
		require.Contains(t, mockSync.bulkActions, "recheck:"+newHash)
		require.NotContains(t, mockSync.bulkActions, "resume:"+newHash)
		actions, _ := script.wait()
		require.Equal(t, []string{"recheck:" + newHash, "resume:" + newHash}, actions,
			"a title rescue resumes only after an observed full recheck")
	})
}

func (m *discPolicyInstanceStore) Get(_ context.Context, id int) (*models.Instance, error) {
	if inst, ok := m.instances[id]; ok {
		return inst, nil
	}
	return &models.Instance{
		ID:           id,
		UseHardlinks: false,
		UseReflinks:  false,
	}, nil
}

func (m *discPolicyInstanceStore) List(_ context.Context) ([]*models.Instance, error) {
	result := make([]*models.Instance, 0, len(m.instances))
	for _, inst := range m.instances {
		result = append(result, inst)
	}
	return result, nil
}

func TestDiscLayoutPolicy_ForcePausedEvenWhenStartPausedFalse(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Movie.2024.BluRay.1080p"

	candidateFiles := qbt.TorrentFiles{
		{Name: "Movie.2024.BluRay.1080p/BDMV/index.bdmv", Size: 100},
		{Name: "Movie.2024.BluRay.1080p/BDMV/STREAM/00000.m2ts", Size: 30_000_000_000},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "Movie.2024.BluRay.1080p/BDMV/index.bdmv", Size: 100},
		{Name: "Movie.2024.BluRay.1080p/BDMV/STREAM/00000.m2ts", Size: 30_000_000_000},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		ContentPath: "/downloads/movies/" + matchedName,
		Progress:    1.0,
		Size:        30_000_000_100,
	}

	mockSync := &discPolicySyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {
				SavePath: "/downloads/movies",
			},
		},
		matchedTorrent: &matchedTorrent,
	}

	mockInstances := &discPolicyInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {ID: instanceID, UseHardlinks: false, UseReflinks: false},
		},
	}

	service := &Service{
		syncManager:      mockSync,
		instanceStore:    mockInstances,
		stringNormalizer: stringutils.NewDefaultNormalizer(),
		releaseCache:     NewReleaseCache(),
		automationSettingsLoader: func(context.Context) (*models.CrossSeedAutomationSettings, error) {
			return models.DefaultCrossSeedAutomationSettings(), nil
		},
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "test-instance",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	startPausedFalse := false
	req := &CrossSeedRequest{
		StartPaused: &startPausedFalse,
	}

	synctest.Test(t, func(t *testing.T) {
		script := startSettleScript(t, service, completeScript(newHash)...)
		withAdder(service)
		result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, matchedName, req, service.releaseCache.Parse(matchedName), sourceFiles, nil, nil)

		require.True(t, result.Success, "Expected success, got: %s", result.Message)
		require.Equal(t, "added", result.Status)

		assert.Contains(t, result.Message, "disc layout", "Result message should mention disc layout")
		assert.Contains(t, result.Message, "BDMV", "Result message should mention the marker")

		actions, polled := script.wait()
		assert.Equal(t, []string{"recheck:" + newHash}, actions, "a disc-layout torrent 1 MiB short of complete stays paused")
		assert.Equal(t, 2, polled, "the disc-layout torrent is watched until its recheck ends")
	})
}

func TestDiscLayoutPolicy_ResumeOnlyAfterFullRecheck(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Movie.2024.DVD-GROUP"

	candidateFiles := qbt.TorrentFiles{
		{Name: "Movie.2024.DVD-GROUP/VIDEO_TS/VIDEO_TS.VOB", Size: 5_000_000_000},
		{Name: "Movie.2024.DVD-GROUP/VIDEO_TS/VTS_01_0.VOB", Size: 1_000_000_000},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "Movie.2024.DVD-GROUP/VIDEO_TS/VIDEO_TS.VOB", Size: 5_000_000_000},
		{Name: "Movie.2024.DVD-GROUP/VIDEO_TS/VTS_01_0.VOB", Size: 1_000_000_000},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		ContentPath: "/downloads/movies/" + matchedName,
		Progress:    1.0,
		Size:        6_000_000_000,
	}

	mockSync := &discPolicySyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {
				SavePath: "/downloads/movies",
			},
		},
		matchedTorrent: &matchedTorrent,
		bulkActions:    make([]string, 0),
	}

	mockInstances := &discPolicyInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {ID: instanceID, UseHardlinks: false, UseReflinks: false},
		},
	}

	service := &Service{
		syncManager:      mockSync,
		instanceStore:    mockInstances,
		stringNormalizer: stringutils.NewDefaultNormalizer(),
		releaseCache:     NewReleaseCache(),
		automationSettingsLoader: func(context.Context) (*models.CrossSeedAutomationSettings, error) {
			return models.DefaultCrossSeedAutomationSettings(), nil
		},
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "test-instance",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	startPausedTrue := true
	req := &CrossSeedRequest{
		StartPaused:    &startPausedTrue,
		SkipAutoResume: false,
	}

	synctest.Test(t, func(t *testing.T) {
		script := startSettleScript(t, service, completeScript(newHash)...)
		withAdder(service)
		result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, matchedName, req, service.releaseCache.Parse(matchedName), sourceFiles, nil, nil)

		require.True(t, result.Success, "Expected success, got: %s", result.Message)

		for _, action := range mockSync.bulkActions {
			assert.NotContains(t, action, "resume", "No resume action should be called for disc layout torrents")
		}

		assert.Contains(t, result.Message, "disc layout", "Result message should mention disc layout")
		assert.Contains(t, result.Message, "VIDEO_TS", "Result message should mention the marker")

		actions, polled := script.wait()
		assert.Equal(t, []string{"recheck:" + newHash}, actions, "a disc-layout torrent 1 MiB short of complete stays paused")
		assert.Equal(t, 2, polled, "the disc-layout torrent is watched until its recheck ends")
	})
}

func TestDiscLayoutPolicy_NonDiscTorrentAllowsAutoResume(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Movie.2024.1080p.BluRay.x264-GROUP"

	candidateFiles := qbt.TorrentFiles{
		{Name: "Movie.2024.1080p.BluRay.x264-GROUP.mkv", Size: 8_000_000_000},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "Movie.2024.1080p.BluRay.x264-GROUP.mkv", Size: 8_000_000_000},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		ContentPath: "/downloads/movies/" + matchedName + ".mkv",
		Progress:    1.0,
		Size:        8_000_000_000,
	}

	mockSync := &discPolicySyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {
				SavePath: "/downloads/movies",
			},
		},
		matchedTorrent: &matchedTorrent,
		bulkActions:    make([]string, 0),
	}

	mockInstances := &discPolicyInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {ID: instanceID, UseHardlinks: false, UseReflinks: false},
		},
	}

	service := &Service{
		syncManager:      mockSync,
		instanceStore:    mockInstances,
		stringNormalizer: stringutils.NewDefaultNormalizer(),
		releaseCache:     NewReleaseCache(),
		automationSettingsLoader: func(context.Context) (*models.CrossSeedAutomationSettings, error) {
			return models.DefaultCrossSeedAutomationSettings(), nil
		},
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "test-instance",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	startPausedTrue := true
	req := &CrossSeedRequest{
		StartPaused:    &startPausedTrue,
		SkipAutoResume: false,
	}

	withAdder(service)
	result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, matchedName, req, service.releaseCache.Parse(matchedName), sourceFiles, nil, nil)

	require.True(t, result.Success, "Expected success, got: %s", result.Message)

	resumeCalled := false
	for _, action := range mockSync.bulkActions {
		if strings.HasPrefix(action, "resume:") {
			resumeCalled = true
			break
		}
	}
	assert.True(t, resumeCalled, "Resume should be called for non-disc perfect match torrents")

	assert.NotContains(t, result.Message, "disc layout", "Non-disc torrent message should not mention disc layout")
}

func TestLinkModeFilesystemFallback_ResumeOnlyAfterFullRecheck(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Movie.2024.1080p.BluRay.x264-GROUP"

	tempDir := t.TempDir()
	downloadsDir := filepath.Join(tempDir, "downloads")
	invalidBaseDir := filepath.Join(tempDir, "not-a-directory")
	require.NoError(t, os.MkdirAll(downloadsDir, 0o755))
	require.NoError(t, os.WriteFile(invalidBaseDir, []byte("file"), 0o600))

	candidateFiles := qbt.TorrentFiles{
		{Name: "Movie.2024.1080p.BluRay.x264-GROUP/movie.mkv", Size: 1_000_000_000},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: "Movie.2024.1080p.BluRay.x264-GROUP/movie.mkv", Size: 1_000_000_000},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		ContentPath: filepath.Join(downloadsDir, matchedName),
		Progress:    1.0,
		Size:        1_000_000_000,
	}

	mockSync := &discPolicySyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {
				SavePath: downloadsDir,
			},
		},
		matchedTorrent: &matchedTorrent,
		bulkActions:    make([]string, 0),
	}

	mockInstances := &discPolicyInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {
				ID:                       instanceID,
				UseHardlinks:             true,
				FallbackToRegularMode:    true,
				HasLocalFilesystemAccess: true,
				HardlinkBaseDir:          invalidBaseDir,
			},
		},
	}

	service := &Service{
		syncManager:      mockSync,
		instanceStore:    mockInstances,
		stringNormalizer: stringutils.NewDefaultNormalizer(),
		releaseCache:     NewReleaseCache(),
		automationSettingsLoader: func(context.Context) (*models.CrossSeedAutomationSettings, error) {
			settings := models.DefaultCrossSeedAutomationSettings()
			return settings, nil
		},
	}
	service.backendPool = fsops.NewPool(mockInstances, local.NewBackend())

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "test-instance",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	startPausedFalse := false
	req := &CrossSeedRequest{
		StartPaused: &startPausedFalse,
	}

	synctest.Test(t, func(t *testing.T) {
		script := startSettleScript(t, service, completeScript(newHash)...)
		withAdder(service)
		result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, matchedName, req, service.releaseCache.Parse(matchedName), sourceFiles, nil, nil)

		require.True(t, result.Success, "Expected success, got: %s", result.Message)
		require.Equal(t, "added", result.Status)
		assert.Contains(t, result.Message, "link-mode filesystem fallback")

		for _, action := range mockSync.bulkActions {
			assert.NotContains(t, action, "resume", "filesystem fallback must not resume immediately")
		}

		actions, polled := script.wait()
		assert.Equal(t, []string{"recheck:" + newHash}, actions, "a filesystem fallback torrent 1 MiB short of complete stays paused")
		assert.Equal(t, 2, polled, "the filesystem fallback torrent is watched until its recheck ends")
	})
}

func TestLinkModeFilesystemFallback_DoesNotRecheckWhenAlignmentFails(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	matchedName := "Movie.2024.1080p.BluRay.x264-GROUP"
	sourceName := "Movie.2024.1080p.BluRay.x264-ALT"

	tempDir := t.TempDir()
	downloadsDir := filepath.Join(tempDir, "downloads")
	invalidBaseDir := filepath.Join(tempDir, "not-a-directory")
	require.NoError(t, os.MkdirAll(downloadsDir, 0o755))
	require.NoError(t, os.WriteFile(invalidBaseDir, []byte("file"), 0o600))

	candidateFiles := qbt.TorrentFiles{
		{Name: matchedName + "/movie.mkv", Size: 1_000_000_000},
	}
	sourceFiles := qbt.TorrentFiles{
		{Name: sourceName + "/movie.mkv", Size: 1_000_000_000},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		ContentPath: filepath.Join(downloadsDir, matchedName),
		Progress:    1.0,
		Size:        1_000_000_000,
	}

	mockSync := &discPolicySyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {
				SavePath: downloadsDir,
			},
		},
		matchedTorrent:  &matchedTorrent,
		bulkActions:     make([]string, 0),
		renameFolderErr: errors.New("rename failed"),
	}

	mockInstances := &discPolicyInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {
				ID:                       instanceID,
				UseHardlinks:             true,
				FallbackToRegularMode:    true,
				HasLocalFilesystemAccess: true,
				HardlinkBaseDir:          invalidBaseDir,
			},
		},
	}

	service := &Service{
		syncManager:      mockSync,
		instanceStore:    mockInstances,
		stringNormalizer: stringutils.NewDefaultNormalizer(),
		releaseCache:     NewReleaseCache(),
		automationSettingsLoader: func(context.Context) (*models.CrossSeedAutomationSettings, error) {
			settings := models.DefaultCrossSeedAutomationSettings()
			return settings, nil
		},
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "test-instance",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	startPausedFalse := false
	req := &CrossSeedRequest{
		StartPaused: &startPausedFalse,
	}

	withAdder(service)
	result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, sourceName, req, service.releaseCache.Parse(sourceName), sourceFiles, nil, nil)

	require.False(t, result.Success)
	require.Equal(t, "alignment_failed", result.Status)
	require.Contains(t, result.Message, "alignment failed")
	require.Empty(t, mockSync.bulkActions)
}

func (*discPolicySyncManager) GetDirectoryContentCtx(context.Context, int, string, qbt.DirectoryContentMode, bool) (any, error) {
	return nil, nil
}
