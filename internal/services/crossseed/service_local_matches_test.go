// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
)

type localMatchSyncManager struct {
	emptySync
	files        map[string]qbt.TorrentFiles
	errorOnFetch error
}

func (m *localMatchSyncManager) GetTorrentFilesBatch(_ context.Context, _ int, hashes []string, _ qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	if m.errorOnFetch != nil {
		return nil, m.errorOnFetch
	}
	result := make(map[string]qbt.TorrentFiles, len(hashes))
	for _, h := range hashes {
		normalized := h
		if files, ok := m.files[normalized]; ok {
			result[normalized] = files
		} else if files, ok := m.files[strings.ToLower(h)]; ok {
			result[normalized] = files
		}
	}
	return result, nil
}

func TestGetSourceFiles_EmptyFileListReturnsError(t *testing.T) {
	sourceHash := "7777777777777777777777777777777777777777"

	mockSync := &localMatchSyncManager{
		files: map[string]qbt.TorrentFiles{
			sourceHash: {},
		},
	}

	svc := testService(t, Parts{Sync: mockSync})

	matchCtx := &localMatchContext{
		ctx:              context.Background(),
		svc:              svc,
		sourceInstanceID: 1,
		sourceHash:       sourceHash,
	}

	err := matchCtx.getSourceFiles()
	require.Error(t, err, "Empty source file list should return an error")
	require.Contains(t, err.Error(), "empty file list")
	require.Equal(t, err, matchCtx.sourceFilesErr, "Error should be stored on matchCtx.sourceFilesErr")
}
