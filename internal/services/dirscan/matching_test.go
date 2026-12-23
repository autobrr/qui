// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"bytes"
	"strings"
	"testing"

	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func buildTorrentBytes(t *testing.T, info *metainfo.Info) []byte {
	t.Helper()

	infoBytes, err := bencode.Marshal(info)
	require.NoError(t, err)

	mi := metainfo.MetaInfo{
		InfoBytes: infoBytes,
		Announce:  "https://example.invalid/announce",
	}

	var buf bytes.Buffer
	require.NoError(t, mi.Write(&buf))
	return buf.Bytes()
}

func TestParseTorrentBytes_MalformedAnnounceList(t *testing.T) {
	info := "d6:lengthi1e4:name8:Test.Rel12:piece lengthi16384e6:pieces20:" + strings.Repeat("a", 20) + "e"
	data := []byte("d13:announce-list0:4:info" + info + "e")

	parsed, err := ParseTorrentBytes(data)
	require.NoError(t, err)
	require.Equal(t, "Test.Rel", parsed.Name)
}

func TestParseTorrentBytes_MultiFilePrefixesRootFolder(t *testing.T) {
	torrentBytes := buildTorrentBytes(t, &metainfo.Info{
		Name:        "Example.Show.S01.1080p.WEB-DL.DDP5.1.x264-GROUP",
		PieceLength: 262144,
		Files: []metainfo.FileInfo{
			{Path: []string{"Example.Show.S01E01.mkv"}, Length: 1},
			{Path: []string{"Example.Show.S01E02.mkv"}, Length: 1},
		},
	})

	parsed, err := ParseTorrentBytes(torrentBytes)
	require.NoError(t, err)
	require.Equal(t, "Example.Show.S01.1080p.WEB-DL.DDP5.1.x264-GROUP", parsed.Name)
	require.Len(t, parsed.Files, 2)
	require.Equal(t, "Example.Show.S01.1080p.WEB-DL.DDP5.1.x264-GROUP/Example.Show.S01E01.mkv", parsed.Files[0].Path)
	require.Equal(t, "Example.Show.S01.1080p.WEB-DL.DDP5.1.x264-GROUP/Example.Show.S01E02.mkv", parsed.Files[1].Path)
}

func TestParseTorrentBytes_MultiFilePreservesMatchingChildFolder(t *testing.T) {
	torrentBytes := buildTorrentBytes(t, &metainfo.Info{
		Name:        "Example.Show.S02.1080p.WEB-DL.x264-GROUP",
		PieceLength: 262144,
		Files: []metainfo.FileInfo{
			{Path: []string{"Example.Show.S02.1080p.WEB-DL.x264-GROUP", "Example.Show.S02E01.mkv"}, Length: 1},
		},
	})

	parsed, err := ParseTorrentBytes(torrentBytes)
	require.NoError(t, err)
	require.Len(t, parsed.Files, 1)
	require.Equal(t, "Example.Show.S02.1080p.WEB-DL.x264-GROUP/Example.Show.S02.1080p.WEB-DL.x264-GROUP/Example.Show.S02E01.mkv", parsed.Files[0].Path)
}

func TestParseTorrentBytes_SanitizesInvalidUTF8(t *testing.T) {
	torrentBytes := buildTorrentBytes(t, &metainfo.Info{
		Name:        "Movie.\xe1.2024.1080p-GROUP",
		PieceLength: 262144,
		Files: []metainfo.FileInfo{
			{Path: []string{"Movie.\xe1.2024.1080p-GROUP.mkv"}, Length: 1},
		},
	})

	parsed, err := ParseTorrentBytes(torrentBytes)
	require.NoError(t, err)
	require.Equal(t, "Movie._024.1080p-GROUP", parsed.Name)
	require.Len(t, parsed.Files, 1)
	require.Equal(t, "Movie._024.1080p-GROUP/Movie._024.1080p-GROUP.mkv", parsed.Files[0].Path)
}

func TestParseTorrentBytes_InvalidUTF8PreservesMatchingChildFolder(t *testing.T) {
	torrentBytes := buildTorrentBytes(t, &metainfo.Info{
		Name:        "Movie.\xe1.2024.1080p-GROUP",
		PieceLength: 262144,
		Files: []metainfo.FileInfo{
			{Path: []string{"Movie.\xe1.2024.1080p-GROUP", "file.mkv"}, Length: 1},
		},
	})

	parsed, err := ParseTorrentBytes(torrentBytes)
	require.NoError(t, err)
	require.Len(t, parsed.Files, 1)
	require.Equal(t, "Movie._024.1080p-GROUP/Movie._024.1080p-GROUP/file.mkv", parsed.Files[0].Path)
}

func TestParseTorrentBytes_DirectionalControls(t *testing.T) {
	for _, tt := range []struct {
		name     string
		filePath []string
		wantPath string
	}{
		{name: "single file", wantPath: "Mira Calder - Étoiles"},
		{name: "relative child", filePath: []string{"Disc\u200f 1", "01 - Étoiles\u202e.flac"}, wantPath: "Mira Calder - Étoiles/Disc 1/01 - Étoiles.flac"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			info := metainfo.Info{Name: "Mira Calder - Étoiles\u200e", Length: 1, PieceLength: 16384}
			if tt.filePath != nil {
				info.Length = 0
				info.Files = []metainfo.FileInfo{{Path: tt.filePath, Length: 1}}
			}
			parsed, err := ParseTorrentBytes(buildTorrentBytes(t, &info))
			require.NoError(t, err)
			require.Equal(t, "Mira Calder - Étoiles", parsed.Name)
			require.Equal(t, []TorrentFile{{Path: tt.wantPath, Size: 1, Offset: 0}}, parsed.Files)
			require.Equal(t, int64(1), parsed.TotalSize)
		})
	}

	for _, info := range []metainfo.Info{
		{Name: "\u200e", PieceLength: 16384, Files: []metainfo.FileInfo{{Path: []string{"track.flac"}, Length: 1}}},
		{Name: "Example Album", PieceLength: 16384, Files: []metainfo.FileInfo{{Path: []string{"\u200e", "track.flac"}, Length: 1}}},
	} {
		_, err := ParseTorrentBytes(buildTorrentBytes(t, &info))
		require.Error(t, err)
	}
}

func TestParseTorrentBytes_MultiFileNormalizesEmptyPathComponents(t *testing.T) {
	tests := []struct {
		name     string
		root     string
		filePath []string
		wantPath string
	}{
		{name: "leading", root: "root", filePath: []string{"", "file"}, wantPath: "root/_/file"},
		{name: "middle", root: "root", filePath: []string{"dir", "", "file"}, wantPath: "root/dir/_/file"},
		{name: "trailing", root: "root", filePath: []string{"dir", ""}, wantPath: "root/dir/_"},
		{name: "consecutive", root: "root", filePath: []string{"dir", "", "", "file"}, wantPath: "root/dir/_/_/file"},
		{name: "underscore root", root: "_", filePath: []string{"", "file"}, wantPath: "_/_/file"},
		{name: "empty root", root: "", filePath: []string{"file"}, wantPath: "_/file"},
		{name: "empty root and component", root: "", filePath: []string{"", "file"}, wantPath: "_/_/file"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			torrentBytes := buildTorrentBytes(t, &metainfo.Info{
				Name:        tt.root,
				PieceLength: 262144,
				Files: []metainfo.FileInfo{
					{Path: tt.filePath, Length: 1},
				},
			})

			parsed, err := ParseTorrentBytes(torrentBytes)
			require.NoError(t, err)
			require.Equal(t, tt.wantPath, parsed.Files[0].Path)
		})
	}
}

func TestShouldAcceptDirScanMatch_RefusesAFileWhosePathAnotherFileHas(t *testing.T) {
	parsed, err := ParseTorrentBytes(buildTorrentBytes(t, &metainfo.Info{
		Name:        "Course",
		PieceLength: 16384,
		Files: []metainfo.FileInfo{
			{Path: []string{"Lecci\xf3n 1.mp4"}, Length: 1000005},
			{Path: []string{"Lecci\xf3n 2.mp4"}, Length: 9000},
			{Path: []string{"Outro.mp4"}, Length: 1000000},
			{Path: []string{"Intro.mp4"}, Length: 800000},
			{Path: []string{"intro.mp4"}, Length: 9001},
		},
	}))
	require.NoError(t, err)
	settings := &models.DirScanSettings{AllowPartial: true, MinPieceRatio: 10, SkipPieceBoundarySafetyCheck: true}

	for local, want := range map[string]struct {
		size   int64
		accept bool
	}{
		"Lecci_.mp4": {1000005, false},
		"Outro.mp4":  {1000000, true},
		"Intro.mp4":  {800000, false},
	} {
		t.Run(local, func(t *testing.T) {
			searchee := &Searchee{Name: "Course", Files: []*ScannedFile{{Path: "/data/Course/" + local, RelPath: local, Size: want.size}}}
			match := NewMatcher(MatchModeStrict, 0).Match(searchee, parsed.Files)
			require.Len(t, match.MatchedFiles, 1)
			decision := shouldAcceptDirScanMatch(match, parsed, settings)
			require.Equal(t, want.accept, decision.Accept, decision.Reason)
		})
	}
}

func TestParseTorrentBytes_MultiFileKeepsDuplicatePadFiles(t *testing.T) {
	torrentBytes := buildTorrentBytes(t, &metainfo.Info{
		Name:        "Pack",
		PieceLength: 262144,
		Files: []metainfo.FileInfo{
			{Path: []string{"part.r00"}, Length: 100000},
			{Path: []string{".pad", "162144"}, Length: 162144},
			{Path: []string{"part.r01"}, Length: 100000},
			{Path: []string{".pad", "162144"}, Length: 162144},
		},
	})

	parsed, err := ParseTorrentBytes(torrentBytes)
	require.NoError(t, err)
	require.Len(t, parsed.Files, 4)
	require.Equal(t, "Pack/.pad/162144", parsed.Files[1].Path)
	require.Equal(t, "Pack/.pad/162144", parsed.Files[3].Path)
}

func TestMatcher_Strict_NormalizesFilenames(t *testing.T) {
	matcher := NewMatcher(MatchModeStrict, 0)

	tests := []struct {
		name        string
		searcheeRel string
		torrentPath string
	}{
		{
			name:        "dots vs spaces",
			searcheeRel: "Movie.2023.2160p.REMUX.mkv",
			torrentPath: "Movie 2023 2160p REMUX.mkv",
		},
		{
			name:        "underscores and brackets",
			searcheeRel: "Movie_2023_[2160p]_(REMUX).mkv",
			torrentPath: "Movie 2023 2160p REMUX.mkv",
		},
		{
			name:        "TRaSH tags removed",
			searcheeRel: "Movie.2023.{tmdb-12345}.REMUX.mkv",
			torrentPath: "Movie 2023 REMUX.mkv",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			searchee := &Searchee{
				Name: tt.searcheeRel,
				Files: []*ScannedFile{{
					RelPath: tt.searcheeRel,
					Size:    123,
				}},
			}
			torrentFiles := []TorrentFile{{
				Path: tt.torrentPath,
				Size: 123,
			}}

			res := matcher.Match(searchee, torrentFiles)
			require.True(t, res.IsPerfectMatch)
			require.True(t, res.IsMatch)
			require.Len(t, res.MatchedFiles, 1)
		})
	}
}

func TestMatcher_Flexible_RequiresExactFileSize(t *testing.T) {
	matcher := NewMatcher(MatchModeFlexible, 5)

	searchee := &Searchee{
		Name: "EPiC.Elvis.Presley.in.Concert.2025",
		Files: []*ScannedFile{{
			RelPath: "EPiC.Elvis.Presley.in.Concert.2025.NORDiC.1080p.AMZN.WEB-DL.H.264-NORViNE.mkv",
			Size:    1040,
		}},
	}
	torrentFiles := []TorrentFile{{
		Path: "EPiC.Elvis.Presley.in.Concert.2025.1080p.AMZN.WEB-DL.H.264-NTb.mkv",
		Size: 1000,
	}}

	res := matcher.Match(searchee, torrentFiles)
	require.False(t, res.IsMatch)
	require.False(t, res.IsPerfectMatch)
	require.Empty(t, res.MatchedFiles)
	require.Len(t, res.UnmatchedSearcheeFiles, 1)
	require.Len(t, res.UnmatchedTorrentFiles, 1)
}

func TestMatcher_Flexible_SameSizeTieBreakByNameAndOrder(t *testing.T) {
	matcher := NewMatcher(MatchModeFlexible, 0)

	searchee := &Searchee{
		Name: "Pack",
		Files: []*ScannedFile{
			{RelPath: "ep.02.mkv", Size: 1000},
			{RelPath: "unrelated.mkv", Size: 1000},
			{RelPath: "ep.03.mkv", Size: 1000},
		},
	}
	torrentFiles := []TorrentFile{
		{Path: "Pack/ep.01.mkv", Size: 1000},
		{Path: "Pack/ep.02.mkv", Size: 1000},
		{Path: "Pack/ep.03.mkv", Size: 1000},
	}

	res := matcher.Match(searchee, torrentFiles)
	require.True(t, res.IsPerfectMatch)
	require.Len(t, res.MatchedFiles, 3)
	require.Equal(t, "Pack/ep.02.mkv", res.MatchedFiles[0].TorrentFile.Path)
	require.Equal(t, "Pack/ep.01.mkv", res.MatchedFiles[1].TorrentFile.Path)
	require.Equal(t, "Pack/ep.03.mkv", res.MatchedFiles[2].TorrentFile.Path)
}

func TestMatcher_Strict_DuplicatePathsSameNameAndSize(t *testing.T) {
	matcher := NewMatcher(MatchModeStrict, 0)

	searchee := &Searchee{
		Name: "Pack",
		Files: []*ScannedFile{
			{RelPath: "a/162144", Size: 162144},
			{RelPath: "b/162144", Size: 162144},
		},
	}
	torrentFiles := []TorrentFile{
		{Path: "Pack/.pad/162144", Size: 162144},
		{Path: "Pack/.pad/162144", Size: 162144},
	}

	res := matcher.Match(searchee, torrentFiles)
	require.True(t, res.IsPerfectMatch)
	require.Len(t, res.MatchedFiles, 2)
	require.Empty(t, res.UnmatchedTorrentFiles)
}
