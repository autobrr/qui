// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/infohash"
)

type divergentCategorySyncManager struct {
	rootlessSavePathSyncManager
	categories map[string]qbt.Category
	created    map[string]string
}

func (m *divergentCategorySyncManager) GetCategories(context.Context, int) (map[string]qbt.Category, error) {
	return m.categories, nil
}

func (m *divergentCategorySyncManager) CreateCategory(_ context.Context, _ int, name, path string) error {
	if m.created == nil {
		m.created = make(map[string]string)
	}
	m.created[name] = path
	if m.categories == nil {
		m.categories = make(map[string]qbt.Category)
	}
	m.categories[name] = qbt.Category{Name: name, SavePath: path}
	return nil
}

func TestProcessCrossSeedCandidate_DivergentCrossCategoryPinsSavePath(t *testing.T) {
	t.Parallel()

	instanceID := 1
	matchedHash := "abcdef0123456789abcdef0123456789abcdef01"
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

	instanceStore := &rootlessSavePathInstanceStore{
		instances: map[int]*models.Instance{
			instanceID: {ID: instanceID, UseHardlinks: false},
		},
	}

	candidate := CrossSeedCandidate{
		InstanceID:   instanceID,
		InstanceName: "Test",
		Torrents:     []*qbt.Torrent{&matchedTorrent},
	}

	tests := []struct {
		name        string
		existing    qbt.Category
		wantCreated map[string]string
	}{
		{
			name:     "existing cross category keeps its own folder",
			existing: qbt.Category{Name: "tv.cross", SavePath: "/downloads/tv.cross"},
		},
		{
			name:        "new cross category inherits the base category folder",
			existing:    qbt.Category{Name: "tv", SavePath: "/downloads/tv"},
			wantCreated: map[string]string{"tv.cross": "/downloads/tv"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sync := &divergentCategorySyncManager{
				files:      map[string]qbt.TorrentFiles{matchedHash: candidateFiles, newHash: sourceFiles},
				props:      map[string]*qbt.TorrentProperties{matchedHash: {SavePath: "/downloads/tv/Show.S01E01"}},
				categories: map[string]qbt.Category{tt.existing.Name: tt.existing},
			}
			service := testService(t, Parts{Sync: sync, Instances: instanceStore})
			req := &CrossSeedRequest{StartPaused: new(true)}

			result := realInjection(service).singleAdd.process(t.Context(), candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, matchedName, req, service.releaseCache.Parse(matchedName), sourceFiles, nil, nil)
			require.True(t, result.Success, result.Message)
			require.Equal(t, runresult.Added, result.Status)
			require.Equal(t, tt.wantCreated, sync.created)
			require.NotNil(t, sync.addedOptions)
			require.Equal(t, "tv.cross", sync.addedOptions["category"])
			require.Equal(t, "false", sync.addedOptions["autoTMM"])
			require.Equal(t, "/downloads/tv/Show.S01E01", sync.addedOptions["savepath"])
		})
	}
}
