// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"bytes"
	"encoding/json"
	"testing"

	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/jackett"
)

func TestLogDirScanAcceptedMatch_PartialIncludesUnmatchedSamples(t *testing.T) {
	var buf bytes.Buffer
	logger := zerolog.New(&buf)

	logDirScanAcceptedMatch(
		&logger,
		&Searchee{Name: "Avatar - De feu et de cendres (2025)"},
		&ParsedTorrent{Name: "Avatar.Fire.and.Ash.2025.2160p.WEB-DL.mkv", InfoHash: "deadbeef00000000000000000000000000000000"},
		&MatchResult{
			IsPartialMatch: true,
			MatchRatio:     0.5,
			MatchedFiles: []MatchedFilePair{
				{TorrentFile: TorrentFile{Path: "Avatar.Fire.and.Ash.2025.2160p.WEB-DL.mkv", Size: 100}},
			},
			UnmatchedSearcheeFiles: []*ScannedFile{
				{RelPath: "Avatar - De feu et de cendres (2025).nfo", Size: 12},
			},
			UnmatchedTorrentFiles: []TorrentFile{
				{Path: "Avatar.Fire.and.Ash.2025.2160p.WEB-DL/Proof/sample.txt", Size: 8},
			},
		},
		dirScanMatchDecision{PieceMatchPercent: 99.98},
	)

	var entry map[string]any
	require.NoError(t, json.Unmarshal(buf.Bytes(), &entry))
	require.Equal(t, true, entry["partial"])
	require.EqualValues(t, 1, entry["matchedFiles"])
	require.EqualValues(t, 1, entry["unmatchedSearcheeFiles"])
	require.EqualValues(t, 1, entry["unmatchedTorrentFiles"])

	searcheeSamples, ok := entry["unmatchedSearcheeSample"].([]any)
	require.True(t, ok)
	require.Len(t, searcheeSamples, 1)

	torrentSamples, ok := entry["unmatchedTorrentSample"].([]any)
	require.True(t, ok)
	require.Len(t, torrentSamples, 1)
}

func TestComputeDirScanMatchSignals(t *testing.T) {
	matcher := NewMatcher(MatchModeStrict, 0)
	tests := []struct {
		name         string
		searchee     *Searchee
		torrentFiles []TorrentFile
		want         dirScanMatchSignals
	}{
		{
			name:         "no match",
			searchee:     &Searchee{Files: []*ScannedFile{{RelPath: "a.mkv", Size: 100}}},
			torrentFiles: []TorrentFile{{Path: "b.mkv", Size: 200}},
			want:         dirScanMatchSignals{},
		},
		{
			name:         "size match only",
			searchee:     &Searchee{Files: []*ScannedFile{{RelPath: "a.mkv", Size: 100}}},
			torrentFiles: []TorrentFile{{Path: "b.mkv", Size: 100}},
			want:         dirScanMatchSignals{HasAnySizeMatch: true},
		},
		{
			name:         "name match only",
			searchee:     &Searchee{Files: []*ScannedFile{{RelPath: "Movie.2025.mkv", Size: 100}}},
			torrentFiles: []TorrentFile{{Path: "Movie 2025.mkv", Size: 200}},
			want:         dirScanMatchSignals{HasAnyNameMatch: true},
		},
		{
			name: "size and name on different files",
			searchee: &Searchee{Files: []*ScannedFile{
				{RelPath: "a.mkv", Size: 100},
				{RelPath: "b.mkv", Size: 200},
			}},
			torrentFiles: []TorrentFile{
				{Path: "a.mkv", Size: 300},
				{Path: "c.mkv", Size: 200},
			},
			want: dirScanMatchSignals{HasAnySizeMatch: true, HasAnyNameMatch: true},
		},
		{
			name:         "name and size on same file",
			searchee:     &Searchee{Files: []*ScannedFile{{RelPath: "Movie.2025.mkv", Size: 100}}},
			torrentFiles: []TorrentFile{{Path: "Movie 2025.mkv", Size: 100}},
			want:         dirScanMatchSignals{HasAnySizeMatch: true, HasAnyNameMatch: true, HasAnyNameAndSizeMatch: true},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := computeDirScanMatchSignals(tt.searchee, &ParsedTorrent{Files: tt.torrentFiles}, matcher)
			require.Equal(t, tt.want, got)
		})
	}
}

func TestLogDirScanMatchRejection_RespectsDebugLevel(t *testing.T) {
	searchee := &Searchee{Name: "Movie", Files: []*ScannedFile{{RelPath: "a.mkv", Size: 100}}}
	parsed := &ParsedTorrent{Name: "Movie", Files: []TorrentFile{{Path: "b.mkv", Size: 100}}}
	matcher := NewMatcher(MatchModeStrict, 0)
	matchRes := matcher.Match(searchee, parsed.Files)
	settings := &models.DirScanSettings{MatchMode: models.MatchModeStrict}
	result := &jackett.SearchResult{Title: "Movie"}
	decision := dirScanMatchDecision{Reason: "no file match"}

	var disabledBuf bytes.Buffer
	infoLogger := zerolog.New(&disabledBuf).Level(zerolog.InfoLevel)
	logDirScanMatchRejection(&infoLogger, searchee, result, parsed, "movie", settings, matchRes, decision, matcher)
	require.Empty(t, disabledBuf.Bytes())

	var debugBuf bytes.Buffer
	debugLogger := zerolog.New(&debugBuf).Level(zerolog.DebugLevel)
	logDirScanMatchRejection(&debugLogger, searchee, result, parsed, "movie", settings, matchRes, decision, matcher)
	var entry map[string]any
	require.NoError(t, json.Unmarshal(debugBuf.Bytes(), &entry))
	require.Equal(t, "possible rename/filename mismatch", entry["hint"])
}
