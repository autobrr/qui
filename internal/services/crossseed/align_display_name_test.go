// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/pkg/infohash"
)

type displayRenameSyncManager struct {
	*rootlessFolderAlignmentSyncManager
	renameErr error
	names     []string
}

func (m *displayRenameSyncManager) RenameTorrent(_ context.Context, _ int, _, name string, _ qbittorrent.Actor) error {
	m.names = append(m.names, name)
	return m.renameErr
}

func TestAlignCrossSeedReportsTheDisplayRenameAndAlignsTheFilesEitherWay(t *testing.T) {
	const (
		hash         = "feedfacefeedfacefeedfacefeedfacefeedface"
		sourceName   = "Example.Movie.2015.1080p.BluRay.x264-GRP.mkv"
		candidateDir = "Example.Movie.2015.LIMITED.1080p.BluRay.x264-GRP"
		targetName   = "Example.Movie.2015.LIMITED.1080p.BluRay.x264-GRP.mkv"
		failed       = "Failed to rename cross-seed torrent display name (cosmetic, continuing)"
		renamed      = "Renamed cross-seed torrent to match existing torrent name"
	)

	tests := map[string]struct {
		renameErr error
		want      map[string]int
	}{
		"the rename works": {nil, map[string]int{failed: 0, renamed: 1}},
		"the rename fails": {errors.New("rename refused"), map[string]int{failed: 1, renamed: 0}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			sync := &displayRenameSyncManager{
				rootlessFolderAlignmentSyncManager: &rootlessFolderAlignmentSyncManager{
					alignmentFailureSyncManager: &alignmentFailureSyncManager{},
					files:                       qbt.TorrentFiles{{Name: sourceName, Size: 4096}},
				},
				renameErr: tt.renameErr,
			}
			service := testService(t, Parts{Sync: sync})
			plan := buildCrossSeedAddPlan(
				qbt.Torrent{Hash: "matchedhash", Name: candidateDir},
				qbt.TorrentFiles{{Name: candidateDir + "/" + targetName, Size: 4096}},
				"single-file",
				service.releaseCache.Parse(sourceName),
				service.releaseCache.Parse(candidateDir),
				qbt.TorrentFiles{{Name: sourceName, Size: 4096}},
			)

			var ok bool
			var activeHash string
			lines := logbudget.Count(t, func() {
				ok, activeHash = realInjection(service).singleAdd.alignCrossSeed(t.Context(), 1, mustParseHash(t, hash), infohash.Hash{}, sourceName, &plan)
			})

			require.True(t, ok)
			require.Equal(t, hash, activeHash)
			require.Equal(t, []string{candidateDir}, sync.names)
			require.Equal(t, []fileRenameInstruction{{oldPath: sourceName, newPath: targetName}}, sync.renames)
			require.Equal(t, tt.want, map[string]int{failed: lines.Message(failed), renamed: lines.Message(renamed)})
		})
	}
}
