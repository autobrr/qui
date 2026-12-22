// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"fmt"
	"testing"
	"time"

	"github.com/rs/zerolog"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/hardlink"
)

func buildBenchMatchInputs(n int, sameNames bool) (*Searchee, []TorrentFile) {
	searcheeFiles := make([]*ScannedFile, n)
	torrentFiles := make([]TorrentFile, n)
	for i := range n {
		size := int64(100_000_000 + i*4096)
		sfRel := fmt.Sprintf("Season.01/Show.Name.S01E%04d.1080p.WEB-DL.x264-GRP.mkv", i)
		tfPath := fmt.Sprintf("Show.Name.S01/Show.Name.S01E%04d.1080p.WEB-DL.x264-GRP.mkv", i)
		if !sameNames {
			tfPath = fmt.Sprintf("Release.Pack/Renamed.Episode.%04d.1080p.BluRay.x264-OTHER.mkv", i)
		}
		searcheeFiles[i] = &ScannedFile{
			Path:    "/data/tv/" + sfRel,
			RelPath: sfRel,
			Size:    size,
		}
		torrentFiles[i] = TorrentFile{
			Path: tfPath,
			Size: size,
		}
	}
	return &Searchee{
		Name:  "Show.Name.S01",
		Path:  "/data/tv/Show.Name.S01",
		Files: searcheeFiles,
	}, torrentFiles
}

func BenchmarkMatcherStrict500(b *testing.B) {
	searchee, torrentFiles := buildBenchMatchInputs(500, true)
	matcher := NewMatcher(MatchModeStrict, 0)
	b.ReportAllocs()
	for b.Loop() {
		res := matcher.Match(searchee, torrentFiles)
		if !res.IsPerfectMatch {
			b.Fatal("expected perfect match")
		}
	}
}

func BenchmarkMatcherFlexible500(b *testing.B) {
	searchee, torrentFiles := buildBenchMatchInputs(500, false)
	matcher := NewMatcher(MatchModeFlexible, 0)
	b.ReportAllocs()
	for b.Loop() {
		res := matcher.Match(searchee, torrentFiles)
		if !res.IsPerfectMatch {
			b.Fatal("expected perfect match")
		}
	}
}

func BenchmarkComputeDirScanMatchSignals500(b *testing.B) {
	searchee, torrentFiles := buildBenchMatchInputs(500, false)
	for i := range torrentFiles {
		torrentFiles[i].Size += 7
	}
	parsed := &ParsedTorrent{Name: "Release.Pack", Files: torrentFiles}
	matcher := NewMatcher(MatchModeStrict, 0)
	b.ReportAllocs()
	for b.Loop() {
		sig := computeDirScanMatchSignals(searchee, parsed, matcher)
		if sig.HasAnyNameMatch || sig.HasAnySizeMatch {
			b.Fatal("expected no match signals")
		}
	}
}

func BenchmarkLogDirScanMatchRejectionDisabled500(b *testing.B) {
	searchee, torrentFiles := buildBenchMatchInputs(500, false)
	for i := range torrentFiles {
		torrentFiles[i].Size += 7
	}
	parsed := &ParsedTorrent{Name: "Release.Pack", Files: torrentFiles}
	matcher := NewMatcher(MatchModeStrict, 0)
	matchRes := matcher.Match(searchee, torrentFiles)
	settings := &models.DirScanSettings{MatchMode: models.MatchModeStrict}
	result := &jackett.SearchResult{Title: "Release.Pack"}
	decision := dirScanMatchDecision{Reason: "no file match"}
	l := zerolog.Nop()
	b.ReportAllocs()
	for b.Loop() {
		logDirScanMatchRejection(&l, searchee, result, parsed, "tv", settings, matchRes, decision, matcher)
	}
}

func setupBenchRefreshDir(b *testing.B, fileCount int) (*Service, int, *ScanResult) {
	b.Helper()
	ctx := b.Context()
	db := testdb.NewMigratedSQLite(b, "dirscan-bench")
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	if err != nil {
		b.Fatal(err)
	}
	instance, err := instanceStore.Create(ctx, "Bench", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	if err != nil {
		b.Fatal(err)
	}
	store := models.NewDirScanStore(db)
	dir, err := store.CreateDirectory(ctx, &models.DirScanDirectory{
		Path:                "/data/bench",
		Enabled:             true,
		TargetInstanceID:    instance.ID,
		ScanIntervalMinutes: 60,
	})
	if err != nil {
		b.Fatal(err)
	}
	svc := &Service{store: store}
	baseTime := time.Date(2026, time.July, 1, 12, 0, 0, 0, time.UTC)
	files := make([]*ScannedFile, fileCount)
	for i := range fileCount {
		p := fmt.Sprintf("/data/bench/show/ep_%05d.mkv", i)
		files[i] = &ScannedFile{
			Path:    p,
			RelPath: fmt.Sprintf("show/ep_%05d.mkv", i),
			Size:    int64(1_000_000 + i),
			ModTime: baseTime,
			FileID:  hardlink.UnixFileID(7, uint64(i+1)),
		}
	}
	scanResult := &ScanResult{
		Searchees: []*Searchee{{
			Name:  "show",
			Path:  "/data/bench/show",
			Files: files,
		}},
	}
	if _, err := svc.refreshTrackedFilesFromScan(ctx, dir.ID, nil, scanResult, &seedingIndex{}, nil); err != nil {
		b.Fatal(err)
	}
	return svc, dir.ID, scanResult
}

func BenchmarkRefreshTrackedFilesFromScanUnchanged1000(b *testing.B) {
	svc, dirID, scanResult := setupBenchRefreshDir(b, 1000)
	ctx := b.Context()
	b.ReportAllocs()
	for b.Loop() {
		if _, err := svc.refreshTrackedFilesFromScan(ctx, dirID, nil, scanResult, &seedingIndex{}, nil); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkRefreshTrackedFilesFromScanChanged1000(b *testing.B) {
	svc, dirID, scanResult := setupBenchRefreshDir(b, 1000)
	ctx := b.Context()
	b.ReportAllocs()
	for b.Loop() {
		for _, f := range scanResult.Searchees[0].Files {
			f.ModTime = f.ModTime.Add(time.Second)
		}
		if _, err := svc.refreshTrackedFilesFromScan(ctx, dirID, nil, scanResult, &seedingIndex{}, nil); err != nil {
			b.Fatal(err)
		}
	}
}
