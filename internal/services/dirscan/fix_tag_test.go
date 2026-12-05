// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"cmp"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/jackett"
)

func TestDirScanFindsAFixTagOnTheMatchedPairs(t *testing.T) {
	t.Parallel()

	s := &Service{parser: NewParser(nil)}
	pair := func(local, remote string) MatchedFilePair {
		return MatchedFilePair{SearcheeFile: &ScannedFile{RelPath: local, Size: 4}, TorrentFile: TorrentFile{Path: remote, Size: 4}}
	}
	tests := []struct {
		name     string
		searchee string
		metadata string
		torrent  string
		pairs    []MatchedFilePair
		want     bool
	}{
		{
			name: "repack folder around a file the metadata prefers", searchee: "Quiet.Orchard.REPACK.1080p.BluRay.x264-NOVA",
			metadata: "Quiet.Orchard.2019.1080p.BluRay.x264-NOVA", torrent: "Quiet.Orchard.2019.1080p.BluRay.x264-NOVA", want: true,
		},
		{
			name: "untagged folder around a repack file", searchee: "Quiet.Orchard.1080p.BluRay.x264-NOVA",
			metadata: "Quiet.Orchard.2019.REPACK.1080p.BluRay.x264-NOVA", torrent: "Quiet.Orchard.2019.REPACK.1080p.BluRay.x264-NOVA",
		},
		{name: "same names", searchee: "Cedar.Harbor.S01E02.1080p.WEB.h264-NOVA", torrent: "Cedar.Harbor.S01E02.1080p.WEB.h264-NOVA"},
		{name: "repack folder", searchee: "Cedar.Harbor.S01E02.REPACK.1080p.WEB.h264-NOVA", torrent: "Cedar.Harbor.S01E02.1080p.WEB.h264-NOVA", want: true},
		{name: "version tag", searchee: "[Lumen] Paper Lantern - 05v2 [1080p]", torrent: "[Lumen] Paper Lantern - 05 [1080p]", want: true},
		{
			name: "repack file inside a season folder", searchee: "Cedar.Harbor.S01.1080p.WEB.h264-NOVA", torrent: "Cedar.Harbor.S01.1080p.WEB.h264-NOVA",
			pairs: []MatchedFilePair{
				pair(`season\Cedar.Harbor.S01E01.1080p.WEB.h264-NOVA.mkv`, "Cedar.Harbor.S01.1080p.WEB.h264-NOVA/Cedar.Harbor.S01E01.1080p.WEB.h264-NOVA.mkv"),
				pair("season/Cedar.Harbor.S01E02.REPACK.1080p.WEB.h264-NOVA.mkv", "Cedar.Harbor.S01.1080p.WEB.h264-NOVA/Cedar.Harbor.S01E02.1080p.WEB.h264-NOVA.mkv"),
			},
			want: true,
		},
		{name: "web source label", searchee: "Cedar.Harbor.S01E02.1080p.WEB-DL.h264-NOVA", torrent: "Cedar.Harbor.S01E02.1080p.WEBRip.h264-NOVA"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got := s.crossesFixTag(&Searchee{Name: tt.searchee}, s.parser.Parse(cmp.Or(tt.metadata, tt.searchee)), &ParsedTorrent{Name: tt.torrent}, &MatchResult{MatchedFiles: tt.pairs})
			require.Equal(t, tt.want, got)
		})
	}
}

func TestInjector_FixTagMatchIsCheckedBeforeItResumes(t *testing.T) {
	const hash = "deadbeef00000000000000000000000000000000"
	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}
	manager := &recordingTorrentManager{}

	synctest.Test(t, func(t *testing.T) {
		settle := &settleFake{polls: []*qbt.Torrent{
			{Hash: hash, State: qbt.TorrentStatePausedUp, Progress: 0},
			{Hash: hash, State: qbt.TorrentStateCheckingUp, Progress: 0.5},
			{Hash: hash, State: qbt.TorrentStatePausedUp, Progress: 1},
			{Hash: hash, State: qbt.TorrentStateUploading, Progress: 1},
			{Hash: hash, State: qbt.TorrentStateUploading, Progress: 1},
		}}
		injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.start(t), nil), nil, nil, testBackendPool(instance))

		res, err := inject(t.Context(), t, injector, &InjectRequest{
			InstanceID:   1,
			TorrentBytes: []byte("x"),
			ParsedTorrent: &ParsedTorrent{
				Name: "Example.Release", InfoHash: hash, PieceLength: 16384,
				Files: []TorrentFile{{Path: "Example.Release/file.mkv", Size: 4}},
			},
			Searchee: &Searchee{
				Name: "Example.Release.REPACK", Path: "/downloads/Example.Release.REPACK",
				Files: []*ScannedFile{{Path: "/downloads/Example.Release.REPACK/file.mkv", RelPath: "file.mkv", Size: 4}},
			},
			MatchResult: &MatchResult{
				MatchedFiles: []MatchedFilePair{{
					SearcheeFile: &ScannedFile{Path: "/downloads/Example.Release.REPACK/file.mkv", RelPath: "file.mkv", Size: 4},
					TorrentFile:  TorrentFile{Path: "Example.Release/file.mkv", Size: 4},
				}},
				IsMatch: true, IsPerfectMatch: true,
			},
			SearchResult: &jackett.SearchResult{Indexer: "Test"},
			FixTag:       true,
		})
		require.NoError(t, err)
		require.True(t, res.Success)
		require.NotContains(t, manager.addOptions, "skip_checking")
		require.Equal(t, "true", manager.addOptions["stopped"])

		time.Sleep(time.Minute)
		synctest.Wait()
		require.True(t, slices.Equal(settle.hashedCalls(), []string{"recheck:" + hash, "resume:" + hash}), settle.hashedCalls())
	})
}

func TestAReflinkTreeKeepsItsLinkedFilesWhenAFixTagNeedsACheck(t *testing.T) {
	_, req := partialLinkTreeRequest(t)
	require.Nil(t, linkedTorrentPaths(req, injectModeReflink))

	req.FixTag = true
	require.Equal(t, linkedTorrentPaths(req, injectModeHardlink), linkedTorrentPaths(req, injectModeReflink))
	require.NotEmpty(t, linkedTorrentPaths(req, injectModeReflink))
}
