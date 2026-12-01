// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package hardlinktree_test

import (
	"slices"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/pkg/hardlinktree"
)

var matchNamePool = []string{
	"a.mkv", "A.MKV", "d/a.mkv", "e/a.mkv", "b.mkv", "a.srt", "a.mkv.srt", "x/b.nfo", "B-1.mkv", "b 1.mkv",
}

func decodeMatchInput(data []byte) ([]hardlinktree.TorrentFile, []hardlinktree.ExistingFile) {
	next := func() byte {
		if len(data) == 0 {
			return 0
		}
		b := data[0]
		data = data[1:]
		return b
	}
	n, m := 1+int(next()%4), 1+int(next()%4)
	candidates := make([]hardlinktree.TorrentFile, 0, n)
	for range n {
		b := next()
		candidates = append(candidates, hardlinktree.TorrentFile{Path: matchNamePool[int(b)%len(matchNamePool)], Size: 1 + int64(b>>4)%2})
	}
	existing := make([]hardlinktree.ExistingFile, 0, m)
	for i := range m {
		b := next()
		existing = append(existing, hardlinktree.ExistingFile{
			AbsPath: "/src/" + strconv.Itoa(i),
			RelPath: matchNamePool[int(b)%len(matchNamePool)],
			Size:    1 + int64(b>>4)%2,
		})
	}
	return candidates, existing
}

func FuzzMatchFilesLinksEachTorrentFileToOneSameSizeSource(f *testing.F) {
	for _, seed := range [][]byte{
		{1, 1, 0x02, 0x03, 0x02, 0x03},
		{1, 1, 0x00, 0x01, 0x00, 0x01},
		{3, 3, 0x02, 0x03, 0x14, 0x00, 0x01, 0x14},
		{2, 2, 0x05, 0x06, 0x00, 0x01, 0x02},
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, data []byte) {
		candidates, existing := decodeMatchInput(data)
		before := slices.Clone(existing)
		matched, err := hardlinktree.MatchFiles(candidates, existing)
		require.Equal(t, before, existing)
		again, againErr := hardlinktree.MatchFiles(candidates, existing)
		require.Equal(t, matched, again)
		require.Equal(t, err, againErr)
		if err != nil {
			var planErr *hardlinktree.LinkPlanError
			require.ErrorAs(t, err, &planErr)
			require.True(t, slices.ContainsFunc(candidates, func(c hardlinktree.TorrentFile) bool { return c.Path == planErr.File }))
			return
		}
		require.Len(t, matched, len(candidates))
		used := map[string]bool{}
		for i, m := range matched {
			require.Equal(t, candidates[i].Path, m.RelPath)
			require.Equal(t, candidates[i].Size, m.Size)
			require.False(t, used[m.AbsPath], "source %s is linked twice", m.AbsPath)
			used[m.AbsPath] = true
			j := slices.IndexFunc(existing, func(e hardlinktree.ExistingFile) bool { return e.AbsPath == m.AbsPath })
			require.GreaterOrEqual(t, j, 0)
			require.Equal(t, candidates[i].Size, existing[j].Size)
		}
	})
}
