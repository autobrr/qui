// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"maps"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/infohash"
)

type reflinkFallbackSafetySyncManager struct {
	emptySync
	files          map[string]qbt.TorrentFiles
	props          map[string]*qbt.TorrentProperties
	addTorrentOpts map[string]string
}

func (m *reflinkFallbackSafetySyncManager) GetTorrentFilesBatch(_ context.Context, _ int, hashes []string, _ qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	result := make(map[string]qbt.TorrentFiles, len(hashes))
	for _, h := range hashes {
		key := h
		if files, ok := m.files[key]; ok {
			cp := make(qbt.TorrentFiles, len(files))
			copy(cp, files)
			result[key] = cp
		}
	}
	return result, nil
}

func (m *reflinkFallbackSafetySyncManager) GetTorrentProperties(_ context.Context, _ int, hash string) (*qbt.TorrentProperties, error) {
	if props, ok := m.props[hash]; ok {
		cp := *props
		return &cp, nil
	}
	return &qbt.TorrentProperties{SavePath: "/downloads"}, nil
}

func (m *reflinkFallbackSafetySyncManager) AddTorrent(_ context.Context, _ int, _ []byte, options map[string]string) (*qbt.TorrentAddResponse, error) {
	m.addTorrentOpts = make(map[string]string, len(options))
	maps.Copy(m.addTorrentOpts, options)
	return nil, nil
}

type reflinkFallbackSafetyInstanceStore struct {
	instances map[int]*models.Instance
}

func (m *reflinkFallbackSafetyInstanceStore) Get(_ context.Context, id int) (*models.Instance, error) {
	if inst, ok := m.instances[id]; ok {
		return inst, nil
	}
	return &models.Instance{ID: id}, nil
}

func (m *reflinkFallbackSafetyInstanceStore) List(_ context.Context) ([]*models.Instance, error) {
	result := make([]*models.Instance, 0, len(m.instances))
	for _, inst := range m.instances {
		result = append(result, inst)
	}
	return result, nil
}

func TestProcessCrossSeedCandidate_ReflinkFallbackReEnablesSafetyChecks(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	instanceID := 1
	matchedHash := "matchedhash"
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	torrentName := "Movie.2024.1080p.WEB-DL-GROUP"

	candidateFiles := qbt.TorrentFiles{{Name: "Movie.2024.mkv", Size: 1_000_000}}
	sourceFiles := qbt.TorrentFiles{{Name: "Movie.2024.mkv", Size: 1_000_001}}

	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        torrentName,
		Progress:    1.0,
		Category:    "movies",
		ContentPath: "/downloads/movies/" + torrentName,
	}

	sync := &reflinkFallbackSafetySyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: candidateFiles,
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: "/downloads/movies"},
		},
	}

	instanceStore := &reflinkFallbackSafetyInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {
				ID:                       instanceID,
				UseReflinks:              true,
				FallbackToRegularMode:    true,
				HasLocalFilesystemAccess: true,
				HardlinkBaseDir:          "",
			},
		},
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

	req := &CrossSeedRequest{}

	result := service.processCrossSeedCandidate(ctx, candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, torrentName, req, service.releaseCache.Parse(torrentName), sourceFiles, nil, nil)
	require.False(t, result.Success)
	require.Equal(t, runresult.Rejected, result.Status)
	require.Contains(t, result.Message, "Content file sizes do not match")
	require.Nil(t, sync.addTorrentOpts, "AddTorrent should not be called when reuse safety checks fail")
}

func TestProcessCrossSeedCandidate_ReflinkAddAllowsSizeMismatch(t *testing.T) {
	t.Parallel()

	instanceID := 1
	matchedHash := "matchedhash"
	torrentName := "Movie.2024.1080p.WEB-DL-GROUP"

	sync := &reflinkFallbackSafetySyncManager{
		files: map[string]qbt.TorrentFiles{
			matchedHash: {{Name: "Movie.2024.mkv", Size: 1_000_000}},
		},
		props: map[string]*qbt.TorrentProperties{
			matchedHash: {SavePath: "/downloads/movies"},
		},
	}
	service := testService(t, Parts{
		Sync: sync,
		Instances: &reflinkFallbackSafetyInstanceStore{
			instances: map[int]*models.Instance{
				instanceID: {ID: instanceID, UseReflinks: true, HasLocalFilesystemAccess: true},
			},
		},
	})
	service.settingsSource = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}
	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "Test",
		Torrents: []*qbt.Torrent{{
			Hash:        matchedHash,
			Name:        torrentName,
			Progress:    1.0,
			Category:    "movies",
			ContentPath: "/downloads/movies/" + torrentName,
		}},
	}
	sourceFiles := qbt.TorrentFiles{{Name: "Movie.2024.mkv", Size: 1_000_001}}

	result := service.processCrossSeedCandidate(t.Context(), candidate, []byte("torrent"), mustParseHash(t, "feedfacefeedfacefeedfacefeedfacefeedface"), infohash.Hash{}, torrentName, &CrossSeedRequest{}, service.releaseCache.Parse(torrentName), sourceFiles, nil, nil)

	require.Equal(t, runresult.ReflinkError, result.Status)
}
