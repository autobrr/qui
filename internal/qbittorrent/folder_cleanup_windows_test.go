// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
)

func TestFolderCleanupWindowsPaths(t *testing.T) {
	d := fsops.HostPaths
	scope := &cleanupScope{d: d, stops: []string{`C:\Data\Torrents`, `C:\Data\Torrents\TV`, `\\nas\share\torrents`},
		ignored: func(string) bool { return false }}
	require.Equal(t, `C:\Data\Torrents\TV`, scope.stopFor(`C:\Data\Torrents\TV\Show`))
	require.Equal(t, `\\nas\share\torrents`, scope.stopFor(`\\nas\share\torrents\x`))
	require.Empty(t, scope.stopFor(`c:\data\torrents\tv\Show`))
	require.Empty(t, scope.stopFor(`D:\elsewhere`))
	require.True(t, pathUnder(d, fsops.NormalizePath(d, `C:\x`), fsops.NormalizePath(d, `C:\`)))
	require.False(t, pathUnder(d, fsops.NormalizePath(d, `C:\Data\TorrentsX`), fsops.NormalizePath(d, `C:\Data\Torrents`)))
	share := d.Clean(`\\nas\share`)
	require.Equal(t, share+`\`, d.Dir(share+`\Show`))
	require.False(t, pathUnder(d, share+`\`, share))
	require.True(t, pathAtOrUnder(d, share+`\`, share))
	require.True(t, pathUnder(d, share+`\Show`, share))
	require.False(t, scope.insideSealed(share, share+`\Show`))

	snap := folderSnapshot{SavePath: `C:\Data\Torrents\TV`, DownloadPath: `C:\Data\Incomplete`, ContentPath: `C:\Data\Incomplete\Show`, Layout: layoutRootFolder}
	anchor, folder, ok := snap.placement(d)
	require.True(t, ok)
	require.Equal(t, `C:\Data\Incomplete`, anchor)
	require.Equal(t, `C:\Data\Incomplete\Show`, folder)
}
