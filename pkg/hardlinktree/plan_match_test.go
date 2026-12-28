// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package hardlinktree_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/pkg/hardlinktree"
)

func TestMatchFilesPicksSourceByNameWithinSizeBucket(t *testing.T) {
	existing := func(relPaths ...string) []hardlinktree.ExistingFile {
		files := make([]hardlinktree.ExistingFile, 0, len(relPaths))
		for _, rel := range relPaths {
			files = append(files, hardlinktree.ExistingFile{AbsPath: "/src/" + rel, RelPath: rel, Size: 10})
		}
		return files
	}

	tests := []struct {
		name       string
		candidates []string
		existing   []hardlinktree.ExistingFile
		wantAbs    []string
		wantErr    error
	}{
		{
			name:       "exact relative path wins over a shared base name",
			candidates: []string{"e/a.mkv"},
			existing:   existing("d/a.mkv", "e/a.mkv"),
			wantAbs:    []string{"/src/e/a.mkv"},
		},
		{
			name:       "the only source with the same base name, ignoring case",
			candidates: []string{"new/A.mkv"},
			existing:   existing("old/a.mkv", "old/b.mkv"),
			wantAbs:    []string{"/src/old/a.mkv"},
		},
		{
			name:       "the only source with the same normalized name",
			candidates: []string{"new/Movie.2024.mkv"},
			existing:   existing("old/movie_2024.mkv", "old/other.mkv"),
			wantAbs:    []string{"/src/old/movie_2024.mkv"},
		},
		{
			name:       "the last unused source of the size when no name matches",
			candidates: []string{"c.mkv"},
			existing:   existing("b.mkv"),
			wantAbs:    []string{"/src/b.mkv"},
		},
		{
			name:       "two sources share the base name and neither path is exact",
			candidates: []string{"f/a.mkv"},
			existing:   existing("d/a.mkv", "e/a.mkv"),
			wantErr:    hardlinktree.ErrCouldNotMatch,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			candidates := make([]hardlinktree.TorrentFile, 0, len(tt.candidates))
			for _, p := range tt.candidates {
				candidates = append(candidates, hardlinktree.TorrentFile{Path: p, Size: 10})
			}

			matched, err := hardlinktree.MatchFiles(candidates, tt.existing)
			if tt.wantErr != nil {
				require.ErrorIs(t, err, tt.wantErr)
				require.Nil(t, matched)
				return
			}
			require.NoError(t, err)

			gotAbs := make([]string, 0, len(matched))
			for _, m := range matched {
				gotAbs = append(gotAbs, m.AbsPath)
			}
			require.Equal(t, tt.wantAbs, gotAbs)
		})
	}
}
