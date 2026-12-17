// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"path/filepath"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
)

func TestProcessLinkMode_AddOfATorrentAlreadyInQBittorrentExists(t *testing.T) {
	t.Parallel()

	e, s, adds := newLostLinkEnv(t)
	adds.addErr = &qbittorrent.DuplicateTorrentError{Existing: &qbt.Torrent{Hash: hash123, Name: "Movie"}}

	result := realInjection(s).singleAdd.processHardlinkMode(t.Context(), linkCheck(t, 1, hash123), CrossSeedCandidate{InstanceID: 1, InstanceName: "qbt1"},
		[]byte("torrent"), hash123, "TorrentName", &CrossSeedRequest{},
		&qbt.Torrent{Hash: strings.Repeat("b", 40), ContentPath: filepath.Join(e.downloads, "Movie")},
		"exact", e.files, e.matchedFiles, &qbt.TorrentProperties{SavePath: e.downloads}, "", "")

	require.False(t, result.Success, "result: %+v", result)
	assert.False(t, result.FallbackToRegular, "a torrent already in qBittorrent does not fall back to regular mode")
	assert.True(t, result.Used)
	assert.Equal(t, runresult.Exists, result.Result.Status)
	assert.Equal(t, existsInThisInstance, result.Result.Message)
	assert.Len(t, adds.added, 1)
	assert.NoFileExists(t, filepath.Join(e.linksB, "Movie", "movie.mkv"), "the link tree is rolled back")
}
