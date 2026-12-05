// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/infohash"
)

type alignmentFailureSyncManager struct {
	emptySync
	files         map[string]qbt.TorrentFiles
	props         map[string]*qbt.TorrentProperties
	addedOptions  map[string]string
	bulkActions   []string
	bulkActionErr error
}

func (m *alignmentFailureSyncManager) GetTorrentFilesBatch(_ context.Context, _ int, hashes []string, _ qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	result := make(map[string]qbt.TorrentFiles, len(hashes))
	for _, hash := range hashes {
		key := hash
		if files, ok := m.files[key]; ok {
			cp := make(qbt.TorrentFiles, len(files))
			copy(cp, files)
			result[key] = cp
		}
	}
	return result, nil
}

func (m *alignmentFailureSyncManager) GetTorrentProperties(_ context.Context, _ int, hash string) (*qbt.TorrentProperties, error) {
	if props, ok := m.props[hash]; ok {
		cp := *props
		return &cp, nil
	}
	return nil, fmt.Errorf("properties not found for %s", hash)
}

func (m *alignmentFailureSyncManager) AddTorrent(_ context.Context, _ int, _ []byte, options map[string]string) (*qbt.TorrentAddResponse, error) {
	m.addedOptions = make(map[string]string, len(options))
	maps.Copy(m.addedOptions, options)
	return nil, nil
}

func (m *alignmentFailureSyncManager) BulkAction(_ context.Context, _ int, hashes []string, action string) error {
	m.bulkActions = append(m.bulkActions, action+":"+strings.Join(hashes, ","))
	if m.bulkActionErr != nil {
		return m.bulkActionErr
	}
	return nil
}

func (m *alignmentFailureSyncManager) RecheckAdded(ctx context.Context, instanceID int, hashes []infohash.Hash) error {
	return m.BulkAction(ctx, instanceID, hashStrings(hashes), "recheck")
}

func (*alignmentFailureSyncManager) RenameTorrentFolder(context.Context, int, string, string, string, qbittorrent.Actor) error {
	return errors.New("folder rename failed")
}

func TestProcessCrossSeedCandidate_AlignmentFailureBeatsLinkFallbackRecheckSuccess(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	torrentName := "Incoming.Release"

	sourceFiles := qbt.TorrentFiles{{Name: "Incoming.Release/movie.mkv", Size: 1024}}
	candidateFiles := qbt.TorrentFiles{{Name: "Existing.Release/movie.mkv", Size: 1024}}

	sync := &alignmentFailureSyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: filepath.Join(t.TempDir(), "downloads")},
		},
	}

	instanceStore := &rootlessSavePathInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {
				ID:                       instanceID,
				UseHardlinks:             true,
				FallbackToRegularMode:    true,
				HasLocalFilesystemAccess: true,
				HardlinkBaseDir:          filepath.Join(t.TempDir(), "hardlinks"),
			},
		},
	}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        "Existing.Release",
		Progress:    1.0,
		ContentPath: filepath.Join(t.TempDir(), "missing", "Existing.Release"),
	}

	service := testService(t, Parts{
		Sync:      sync,
		Instances: instanceStore,
	})
	service.settingsSource = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "Test",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, torrentName, &CrossSeedRequest{}, service.releaseCache.Parse(torrentName), sourceFiles, nil, nil)
	require.False(t, result.Success)
	require.Equal(t, runresult.AlignmentFailed, result.Status)
	require.Contains(t, result.Message, "alignment failed")
	require.NotNil(t, result.MatchedTorrent)
	require.Equal(t, matchedHash, result.MatchedTorrent.Hash)
	require.NotNil(t, sync.addedOptions)
	require.Empty(t, sync.bulkActions, "alignment failure should not continue into recheck or resume")
}

func TestProcessCrossSeedCandidate_AlignmentFailureReturnsPauseError(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	torrentName := "Incoming.Release"

	sourceFiles := qbt.TorrentFiles{{Name: "Incoming.Release/movie.mkv", Size: 1024}}
	candidateFiles := qbt.TorrentFiles{{Name: "Existing.Release/movie.mkv", Size: 1024}}
	pauseErr := errors.New("pause failed")

	sync := &alignmentFailureSyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
			newHash:     sourceFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: filepath.Join(t.TempDir(), "downloads")},
		},
		bulkActionErr: pauseErr,
	}

	instanceStore := &rootlessSavePathInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {ID: instanceID},
		},
	}

	matchedTorrent := qbt.Torrent{
		Hash:     matchedHash,
		Name:     "Existing.Release",
		Progress: 1.0,
		Size:     1024,
	}

	service := testService(t, Parts{
		Sync:      sync,
		Instances: instanceStore,
	})
	service.settingsSource = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}

	startPaused := false
	req := &CrossSeedRequest{StartPaused: &startPaused}
	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "Test",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, torrentName, req, service.releaseCache.Parse(torrentName), sourceFiles, nil, nil)
	require.False(t, result.Success)
	require.Equal(t, runresult.PauseFailed, result.Status)
	require.Contains(t, result.Message, "failed to pause torrent")
	require.Contains(t, result.Message, pauseErr.Error())
	require.NotContains(t, result.Message, "left paused")
	require.NotNil(t, result.MatchedTorrent)
	require.Equal(t, matchedHash, result.MatchedTorrent.Hash)
	require.Contains(t, sync.bulkActions, "pause:"+newHash)
}
