// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/pkg/infohash"
)

func TestBuildAlignmentPlan(t *testing.T) {
	tests := []struct {
		name          string
		torrentFiles  []TorrentFile
		searcheePath  string
		searcheeIsDir bool
		matched       []MatchedFilePair
		wantNeeded    bool
		wantStrip     bool
		wantSource    string
		wantTarget    string
		wantFolder    bool
		wantFiles     []crossseed.FileRename
	}{
		{
			name:          "folder mismatch, identical filenames",
			torrentFiles:  []TorrentFile{{Path: "Linux.Distribution.Release.01/a.iso", Size: 1}},
			searcheePath:  "/data/isos/Release 01",
			searcheeIsDir: true,
			matched: []MatchedFilePair{{
				SearcheeFile: &ScannedFile{RelPath: "a.iso", Size: 1},
				TorrentFile:  TorrentFile{Path: "Linux.Distribution.Release.01/a.iso", Size: 1},
			}},
			wantNeeded: true,
			wantSource: "Linux.Distribution.Release.01",
			wantTarget: "Release 01",
			wantFolder: true,
		},
		{
			name:          "folder and filename mismatch",
			torrentFiles:  []TorrentFile{{Path: "Some.Release/movie.2020.mkv", Size: 2}},
			searcheePath:  "/media/Release Folder",
			searcheeIsDir: true,
			matched: []MatchedFilePair{{
				SearcheeFile: &ScannedFile{RelPath: "Movie (2020).mkv", Size: 2},
				TorrentFile:  TorrentFile{Path: "Some.Release/movie.2020.mkv", Size: 2},
			}},
			wantNeeded: true,
			wantSource: "Some.Release",
			wantTarget: "Release Folder",
			wantFolder: true,
			wantFiles:  []crossseed.FileRename{{OldPath: "Some.Release/movie.2020.mkv", NewPath: "Some.Release/Movie (2020).mkv"}},
		},
		{
			name:          "nested subdir, folder mismatch only",
			torrentFiles:  []TorrentFile{{Path: "Root/Sub/a.mkv", Size: 3}},
			searcheePath:  "/x/Target",
			searcheeIsDir: true,
			matched: []MatchedFilePair{{
				SearcheeFile: &ScannedFile{RelPath: "Sub/a.mkv", Size: 3},
				TorrentFile:  TorrentFile{Path: "Root/Sub/a.mkv", Size: 3},
			}},
			wantNeeded: true,
			wantSource: "Root",
			wantTarget: "Target",
			wantFolder: true,
		},
		{
			name:          "identical folder and filenames, no alignment",
			torrentFiles:  []TorrentFile{{Path: "Release 01/a.iso", Size: 1}},
			searcheePath:  "/data/isos/Release 01",
			searcheeIsDir: true,
			matched: []MatchedFilePair{{
				SearcheeFile: &ScannedFile{RelPath: "a.iso", Size: 1},
				TorrentFile:  TorrentFile{Path: "Release 01/a.iso", Size: 1},
			}},
			wantNeeded: false,
		},
		{
			name:          "rootless torrent, identical filename, no alignment",
			torrentFiles:  []TorrentFile{{Path: "a.iso", Size: 1}},
			searcheePath:  "/data/isos/whatever",
			searcheeIsDir: true,
			matched: []MatchedFilePair{{
				SearcheeFile: &ScannedFile{RelPath: "a.iso", Size: 1},
				TorrentFile:  TorrentFile{Path: "a.iso", Size: 1},
			}},
			wantNeeded: false,
		},
		{
			name:          "rootless torrent, differing filename, file rename only",
			torrentFiles:  []TorrentFile{{Path: "ep01.mkv", Size: 5}},
			searcheePath:  "/data/tv/Season 01",
			searcheeIsDir: true,
			matched: []MatchedFilePair{{
				SearcheeFile: &ScannedFile{RelPath: "Show S01E01.mkv", Size: 5},
				TorrentFile:  TorrentFile{Path: "ep01.mkv", Size: 5},
			}},
			wantNeeded: true,
			wantSource: "",
			wantTarget: "",
			wantFolder: false,
			wantFiles:  []crossseed.FileRename{{OldPath: "ep01.mkv", NewPath: "Show S01E01.mkv"}},
		},
		{
			name:          "foldered torrent matched to single loose file, identical filename, strip only",
			torrentFiles:  []TorrentFile{{Path: "Some.Folder/Movie.mkv", Size: 7}},
			searcheePath:  "/downloads/Movie.mkv",
			searcheeIsDir: false,
			matched: []MatchedFilePair{{
				SearcheeFile: &ScannedFile{RelPath: "Movie.mkv", Size: 7},
				TorrentFile:  TorrentFile{Path: "Some.Folder/Movie.mkv", Size: 7},
			}},
			wantNeeded: false,
			wantStrip:  true,
		},
		{
			name:          "foldered torrent matched to single loose file, differing filename, strip and rename",
			torrentFiles:  []TorrentFile{{Path: "Some.Folder/movie.mkv", Size: 7}},
			searcheePath:  "/downloads/Movie (2020).mkv",
			searcheeIsDir: false,
			matched: []MatchedFilePair{{
				SearcheeFile: &ScannedFile{RelPath: "Movie (2020).mkv", Size: 7},
				TorrentFile:  TorrentFile{Path: "Some.Folder/movie.mkv", Size: 7},
			}},
			wantNeeded: true,
			wantStrip:  true,
			wantSource: "Some.Folder",
			wantFiles:  []crossseed.FileRename{{OldPath: "movie.mkv", NewPath: "Movie (2020).mkv"}},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := &InjectRequest{
				ParsedTorrent: &ParsedTorrent{Files: tt.torrentFiles},
				Searchee:      &Searchee{Path: tt.searcheePath},
				MatchResult:   &MatchResult{MatchedFiles: tt.matched},
			}
			plan := buildAlignmentPlan(fsops.HostPaths, req, tt.searcheeIsDir)

			if plan.needed() != tt.wantNeeded {
				t.Fatalf("needed() = %v, want %v (plan=%+v)", plan.needed(), tt.wantNeeded, plan)
			}
			if plan.stripRoot != tt.wantStrip {
				t.Errorf("stripRoot = %v, want %v", plan.stripRoot, tt.wantStrip)
			}
			if !tt.wantNeeded {
				return
			}
			if plan.sourceRoot != tt.wantSource {
				t.Errorf("sourceRoot = %q, want %q", plan.sourceRoot, tt.wantSource)
			}
			if plan.targetRoot != tt.wantTarget {
				t.Errorf("targetRoot = %q, want %q", plan.targetRoot, tt.wantTarget)
			}
			if plan.renameFolder != tt.wantFolder {
				t.Errorf("renameFolder = %v, want %v", plan.renameFolder, tt.wantFolder)
			}
			if len(plan.fileRenames) != len(tt.wantFiles) {
				t.Fatalf("fileRenames = %+v, want %+v", plan.fileRenames, tt.wantFiles)
			}
			for i := range tt.wantFiles {
				if plan.fileRenames[i] != tt.wantFiles[i] {
					t.Errorf("fileRenames[%d] = %+v, want %+v", i, plan.fileRenames[i], tt.wantFiles[i])
				}
			}
		})
	}
}

type alignFakeManager struct {
	mu                sync.Mutex
	hash              string
	files             qbt.TorrentFiles
	addOptions        map[string]string
	fileRenames       [][2]string
	folderRenames     [][2]string
	renameLog         []string
	renameErr         error
	filesErr          error
	visibleAfterCalls int
	filesCalls        int
}

func (m *alignFakeManager) visibleLocked() bool {
	return m.filesCalls >= m.visibleAfterCalls
}

func (m *alignFakeManager) AddTorrent(_ context.Context, _ int, _ []byte, options map[string]string) (*qbt.TorrentAddResponse, error) {
	m.addOptions = options
	return nil, nil
}

func (m *alignFakeManager) RenameTorrentFile(_ context.Context, _ int, _, oldPath, newPath string, _ qbittorrent.Actor) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.fileRenames = append(m.fileRenames, [2]string{oldPath, newPath})
	m.renameLog = append(m.renameLog, "file")
	if !m.visibleLocked() {
		return errors.New("torrent not found")
	}
	if m.renameErr != nil {
		return m.renameErr
	}
	for i := range m.files {
		if m.files[i].Name == oldPath {
			m.files[i].Name = newPath
		}
	}
	return nil
}

func (m *alignFakeManager) RenameTorrentFolder(_ context.Context, _ int, _, oldPath, newPath string, _ qbittorrent.Actor) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.folderRenames = append(m.folderRenames, [2]string{oldPath, newPath})
	m.renameLog = append(m.renameLog, "folder")
	if !m.visibleLocked() {
		return errors.New("torrent not found")
	}
	if m.renameErr != nil {
		return m.renameErr
	}
	for i := range m.files {
		name := m.files[i].Name
		switch {
		case name == oldPath:
			m.files[i].Name = newPath
		case strings.HasPrefix(name, oldPath+"/"):
			m.files[i].Name = newPath + "/" + strings.TrimPrefix(name, oldPath+"/")
		}
	}
	return nil
}

func (m *alignFakeManager) GetTorrentFilesBatch(_ context.Context, _ int, _ []string, _ qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.filesErr != nil {
		return nil, m.filesErr
	}
	m.filesCalls++
	if !m.visibleLocked() {
		return map[string]qbt.TorrentFiles{}, nil
	}
	cloned := make(qbt.TorrentFiles, len(m.files))
	copy(cloned, m.files)
	return map[string]qbt.TorrentFiles{strings.ToLower(m.hash): cloned}, nil
}

func (m *alignFakeManager) currentNames() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	names := make([]string, len(m.files))
	for i, f := range m.files {
		names[i] = f.Name
	}
	return names
}

func TestInjector_Inject_AlignsFolderToDiskAndRechecks(t *testing.T) {
	searcheeDir := filepath.Join(t.TempDir(), "Release 01")
	if err := os.MkdirAll(searcheeDir, 0o755); err != nil {
		t.Fatalf("mkdir searchee: %v", err)
	}

	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}

	manager := &alignFakeManager{
		hash: "deadbeef01000000000000000000000000000000",
		files: qbt.TorrentFiles{
			{Name: "Linux.Distribution.Release.01/a.iso", Size: 4},
			{Name: "Linux.Distribution.Release.01/b.iso", Size: 5},
		},
	}
	settle := &settleFake{}
	injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.idle(), nil), nil, nil, testBackendPool(instance))

	req := &InjectRequest{
		InstanceID:   1,
		TorrentBytes: []byte("x"),
		ParsedTorrent: &ParsedTorrent{
			Name:     "Linux.Distribution.Release.01",
			InfoHash: "deadbeef01000000000000000000000000000000",
			Files: []TorrentFile{
				{Path: "Linux.Distribution.Release.01/a.iso", Size: 4},
				{Path: "Linux.Distribution.Release.01/b.iso", Size: 5},
			},
			PieceLength: 16384,
		},
		Searchee: &Searchee{
			Name: "Release 01",
			Path: searcheeDir,
			Files: []*ScannedFile{
				{Path: filepath.Join(searcheeDir, "a.iso"), RelPath: "a.iso", Size: 4},
				{Path: filepath.Join(searcheeDir, "b.iso"), RelPath: "b.iso", Size: 5},
			},
		},
		MatchResult: &MatchResult{
			MatchedFiles: []MatchedFilePair{
				{SearcheeFile: &ScannedFile{RelPath: "a.iso", Size: 4}, TorrentFile: TorrentFile{Path: "Linux.Distribution.Release.01/a.iso", Size: 4}},
				{SearcheeFile: &ScannedFile{RelPath: "b.iso", Size: 5}, TorrentFile: TorrentFile{Path: "Linux.Distribution.Release.01/b.iso", Size: 5}},
			},
			IsMatch:        true,
			IsPerfectMatch: true,
		},
		SearchResult: &jackett.SearchResult{Indexer: "Test"},
		StartPaused:  false,
	}

	res, err := inject(context.Background(), t, injector, req)
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	if !res.Success {
		t.Fatalf("expected success, got %+v", res)
	}

	if manager.addOptions["paused"] != "true" || manager.addOptions["stopped"] != "true" {
		t.Errorf("expected paused+stopped add options, got %+v", manager.addOptions)
	}
	if manager.addOptions["skip_checking"] != "true" {
		t.Errorf("expected skip_checking when alignment is needed, got %+v", manager.addOptions)
	}

	if len(manager.folderRenames) != 1 || manager.folderRenames[0] != [2]string{"Linux.Distribution.Release.01", "Release 01"} {
		t.Fatalf("expected folder rename to on-disk name, got %+v", manager.folderRenames)
	}
	if len(manager.fileRenames) != 0 {
		t.Errorf("expected no file renames (filenames already match), got %+v", manager.fileRenames)
	}

	for _, name := range manager.currentNames() {
		if !strings.HasPrefix(name, "Release 01/") {
			t.Errorf("torrent file %q not aligned under on-disk folder", name)
		}
	}

	if len(settle.calls()) != 1 || settle.calls()[0] != "recheck" {
		t.Fatalf("expected a single recheck, got %+v", settle.calls())
	}
}

func TestInjector_Inject_AlignsTorrentListedUnderV2ID(t *testing.T) {
	v1 := strings.Repeat("a", 40)
	v2 := strings.Repeat("b", 64)
	qbitID := v2[:40]

	synctest.Test(t, func(t *testing.T) {
		searcheeDir := filepath.Join(t.TempDir(), "Release 01")
		if err := os.MkdirAll(searcheeDir, 0o755); err != nil {
			t.Fatalf("mkdir searchee: %v", err)
		}

		instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}
		manager := &alignFakeManager{
			hash:  qbitID,
			files: qbt.TorrentFiles{{Name: "Linux.Distribution.Release.01/a.iso", Size: 4}},
		}
		settle := &settleFake{}
		injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.idle(), nil), nil, nil, testBackendPool(instance))

		req := &InjectRequest{
			InstanceID:   1,
			TorrentBytes: []byte("x"),
			ParsedTorrent: &ParsedTorrent{
				Name:        "Linux.Distribution.Release.01",
				InfoHash:    v1,
				InfoHashV2:  v2,
				Files:       []TorrentFile{{Path: "Linux.Distribution.Release.01/a.iso", Size: 4}},
				PieceLength: 16384,
			},
			Searchee: &Searchee{
				Name:  "Release 01",
				Path:  searcheeDir,
				Files: []*ScannedFile{{Path: filepath.Join(searcheeDir, "a.iso"), RelPath: "a.iso", Size: 4}},
			},
			MatchResult: &MatchResult{
				MatchedFiles: []MatchedFilePair{
					{SearcheeFile: &ScannedFile{RelPath: "a.iso", Size: 4}, TorrentFile: TorrentFile{Path: "Linux.Distribution.Release.01/a.iso", Size: 4}},
				},
				IsMatch:        true,
				IsPerfectMatch: true,
			},
			SearchResult: &jackett.SearchResult{Indexer: "Test"},
		}

		res, err := inject(t.Context(), t, injector, req)
		if err != nil {
			t.Fatalf("inject: %v", err)
		}
		if !res.Success {
			t.Fatalf("expected success, got %+v", res)
		}
		if got := manager.currentNames(); !slices.Equal(got, []string{"Release 01/a.iso"}) {
			t.Fatalf("torrent files = %v, want the on-disk folder", got)
		}
		if got := settle.hashedCalls(); len(got) == 0 || got[0] != "recheck:"+qbitID {
			t.Fatalf("settle calls = %v, want the first recheck on %s", got, qbitID)
		}
	})
}

func TestInjector_Inject_AlignsRootlessFileNameToDisk(t *testing.T) {
	searcheeDir := filepath.Join(t.TempDir(), "Season 01")
	if err := os.MkdirAll(searcheeDir, 0o755); err != nil {
		t.Fatalf("mkdir searchee: %v", err)
	}

	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}

	manager := &alignFakeManager{
		hash:  "deadbeef04000000000000000000000000000000",
		files: qbt.TorrentFiles{{Name: "ep01.mkv", Size: 6}},
	}
	settle := &settleFake{}
	injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.idle(), nil), nil, nil, testBackendPool(instance))

	req := &InjectRequest{
		InstanceID:   1,
		TorrentBytes: []byte("x"),
		ParsedTorrent: &ParsedTorrent{
			Name:        "ep01",
			InfoHash:    "deadbeef04000000000000000000000000000000",
			Files:       []TorrentFile{{Path: "ep01.mkv", Size: 6}},
			PieceLength: 16384,
		},
		Searchee: &Searchee{
			Name:  "Season 01",
			Path:  searcheeDir,
			Files: []*ScannedFile{{Path: filepath.Join(searcheeDir, "Show S01E01.mkv"), RelPath: "Show S01E01.mkv", Size: 6}},
		},
		MatchResult: &MatchResult{
			MatchedFiles:   []MatchedFilePair{{SearcheeFile: &ScannedFile{RelPath: "Show S01E01.mkv", Size: 6}, TorrentFile: TorrentFile{Path: "ep01.mkv", Size: 6}}},
			IsMatch:        true,
			IsPerfectMatch: true,
		},
		SearchResult: &jackett.SearchResult{Indexer: "Test"},
		StartPaused:  false,
	}

	res, err := inject(context.Background(), t, injector, req)
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	if !res.Success {
		t.Fatalf("expected success, got %+v", res)
	}

	if len(manager.folderRenames) != 0 {
		t.Errorf("expected no folder rename for a rootless torrent, got %+v", manager.folderRenames)
	}
	if len(manager.fileRenames) != 1 || manager.fileRenames[0] != [2]string{"ep01.mkv", "Show S01E01.mkv"} {
		t.Fatalf("expected file rename to on-disk name, got %+v", manager.fileRenames)
	}
	if names := manager.currentNames(); len(names) != 1 || names[0] != "Show S01E01.mkv" {
		t.Errorf("torrent file not aligned to on-disk name, got %+v", names)
	}
	if len(settle.calls()) != 1 || settle.calls()[0] != "recheck" {
		t.Fatalf("expected a single recheck, got %+v", settle.calls())
	}
}

func TestInjector_Inject_AlignmentFailure_ReportsFailureAndDoesNotResume(t *testing.T) {
	searcheeDir := filepath.Join(t.TempDir(), "Release 01")
	if err := os.MkdirAll(searcheeDir, 0o755); err != nil {
		t.Fatalf("mkdir searchee: %v", err)
	}

	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}

	manager := &alignFakeManager{
		hash:      "deadbeef03000000000000000000000000000000",
		files:     qbt.TorrentFiles{{Name: "Linux.Distribution.Release.01/a.iso", Size: 4}},
		renameErr: errors.New("qBittorrent instance does not support folder renaming"),
	}
	settle := &settleFake{}
	injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.idle(), nil), nil, nil, testBackendPool(instance))

	req := &InjectRequest{
		InstanceID:   1,
		TorrentBytes: []byte("x"),
		ParsedTorrent: &ParsedTorrent{
			Name:        "Linux.Distribution.Release.01",
			InfoHash:    "deadbeef03000000000000000000000000000000",
			Files:       []TorrentFile{{Path: "Linux.Distribution.Release.01/a.iso", Size: 4}},
			PieceLength: 16384,
		},
		Searchee: &Searchee{
			Name:  "Release 01",
			Path:  searcheeDir,
			Files: []*ScannedFile{{Path: filepath.Join(searcheeDir, "a.iso"), RelPath: "a.iso", Size: 4}},
		},
		MatchResult: &MatchResult{
			MatchedFiles:   []MatchedFilePair{{SearcheeFile: &ScannedFile{RelPath: "a.iso", Size: 4}, TorrentFile: TorrentFile{Path: "Linux.Distribution.Release.01/a.iso", Size: 4}}},
			IsMatch:        true,
			IsPerfectMatch: true,
		},
		SearchResult: &jackett.SearchResult{Indexer: "Test"},
		StartPaused:  false,
	}

	res, err := inject(context.Background(), t, injector, req)
	if err != nil {
		t.Fatalf("inject returned error: %v", err)
	}
	if res.Success {
		t.Fatalf("expected Success=false when alignment fails, got %+v", res)
	}
	if res.Class != crossseed.ClassStranded {
		t.Errorf("Class = %q, want %q", res.Class, crossseed.ClassStranded)
	}
	if res.ErrorMessage == "" {
		t.Errorf("expected an error message describing the alignment failure")
	}
	if len(settle.calls()) != 0 {
		t.Errorf("expected no recheck when alignment fails, got %+v", settle.calls())
	}
}

func TestInjector_Inject_NoAlignmentWhenNamesMatch(t *testing.T) {
	searcheeDir := filepath.Join(t.TempDir(), "Release 01")
	if err := os.MkdirAll(searcheeDir, 0o755); err != nil {
		t.Fatalf("mkdir searchee: %v", err)
	}

	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}

	manager := &alignFakeManager{
		hash:  "deadbeef02000000000000000000000000000000",
		files: qbt.TorrentFiles{{Name: "Release 01/a.iso", Size: 4}},
	}
	settle := &settleFake{}
	injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.idle(), nil), nil, nil, testBackendPool(instance))

	req := &InjectRequest{
		InstanceID:   1,
		TorrentBytes: []byte("x"),
		ParsedTorrent: &ParsedTorrent{
			Name:        "Release 01",
			InfoHash:    "deadbeef02000000000000000000000000000000",
			Files:       []TorrentFile{{Path: "Release 01/a.iso", Size: 4}},
			PieceLength: 16384,
		},
		Searchee: &Searchee{
			Name:  "Release 01",
			Path:  searcheeDir,
			Files: []*ScannedFile{{Path: filepath.Join(searcheeDir, "a.iso"), RelPath: "a.iso", Size: 4}},
		},
		MatchResult: &MatchResult{
			MatchedFiles:   []MatchedFilePair{{SearcheeFile: &ScannedFile{RelPath: "a.iso", Size: 4}, TorrentFile: TorrentFile{Path: "Release 01/a.iso", Size: 4}}},
			IsMatch:        true,
			IsPerfectMatch: true,
		},
		SearchResult: &jackett.SearchResult{Indexer: "Test"},
		StartPaused:  false,
	}

	res, err := inject(context.Background(), t, injector, req)
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	if !res.Success {
		t.Fatalf("expected success, got %+v", res)
	}

	if len(manager.folderRenames) != 0 || len(manager.fileRenames) != 0 {
		t.Errorf("expected no renames when names match, got folders=%+v files=%+v", manager.folderRenames, manager.fileRenames)
	}
	if manager.addOptions["skip_checking"] != "true" {
		t.Errorf("expected skip_checking on the fast path, got %+v", manager.addOptions)
	}
	if len(settle.calls()) != 0 {
		t.Errorf("expected no recheck on the fast path, got %+v", settle.calls())
	}
}

func alignmentRecheckRequest(t *testing.T) (*models.Instance, *alignFakeManager, *InjectRequest) {
	t.Helper()
	searcheeDir := filepath.Join(t.TempDir(), "Release 01")
	if err := os.MkdirAll(searcheeDir, 0o755); err != nil {
		t.Fatalf("mkdir searchee: %v", err)
	}
	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}
	manager := &alignFakeManager{
		hash:  "deadbeef05000000000000000000000000000000",
		files: qbt.TorrentFiles{{Name: "Linux.Distribution.Release.01/a.iso", Size: 4}},
	}
	req := &InjectRequest{
		InstanceID:   1,
		TorrentBytes: []byte("x"),
		ParsedTorrent: &ParsedTorrent{
			Name:        "Linux.Distribution.Release.01",
			InfoHash:    "deadbeef05000000000000000000000000000000",
			Files:       []TorrentFile{{Path: "Linux.Distribution.Release.01/a.iso", Size: 4}},
			PieceLength: 16384,
		},
		Searchee: &Searchee{
			Name:  "Release 01",
			Path:  searcheeDir,
			Files: []*ScannedFile{{Path: filepath.Join(searcheeDir, "a.iso"), RelPath: "a.iso", Size: 4}},
		},
		MatchResult: &MatchResult{
			MatchedFiles:   []MatchedFilePair{{SearcheeFile: &ScannedFile{RelPath: "a.iso", Size: 4}, TorrentFile: TorrentFile{Path: "Linux.Distribution.Release.01/a.iso", Size: 4}}},
			IsMatch:        true,
			IsPerfectMatch: true,
		},
		SearchResult: &jackett.SearchResult{Indexer: "Test"},
	}
	return instance, manager, req
}

func TestInjector_Inject_AlignmentRecheckFailure_IsRetried(t *testing.T) {
	instance, manager, req := alignmentRecheckRequest(t)
	synctest.Test(t, func(t *testing.T) {
		settle := &settleFake{
			recheckFailures: 1,
			polls: []*qbt.Torrent{
				{Hash: "deadbeef05000000000000000000000000000000", State: qbt.TorrentStateStoppedUp, Progress: 1},
				{Hash: "deadbeef05000000000000000000000000000000", State: qbt.TorrentStateCheckingUp, Progress: 0.5},
				{Hash: "deadbeef05000000000000000000000000000000", State: qbt.TorrentStatePausedUp, Progress: 1},
				{Hash: "deadbeef05000000000000000000000000000000", State: qbt.TorrentStateUploading, Progress: 1},
				{Hash: "deadbeef05000000000000000000000000000000", State: qbt.TorrentStateUploading, Progress: 1},
			},
		}
		injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.start(t), nil), nil, nil, testBackendPool(instance))

		res, err := inject(t.Context(), t, injector, req)
		if err != nil || !res.Success {
			t.Fatalf("inject: res=%+v err=%v", res, err)
		}
		time.Sleep(time.Minute)
		synctest.Wait()
		if got := settle.calls(); !slices.Equal(got, []string{"recheck", "recheck", "resume"}) {
			t.Fatalf("settle calls = %v, want recheck, recheck, resume", got)
		}
	})
}

func TestInjector_Inject_AlignmentSettleQueueFull_ReportsFailure(t *testing.T) {
	instance, manager, req := alignmentRecheckRequest(t)
	settle := &settleFake{}
	settler := settle.idle()
	for full := false; !full; {
		full = settler.Settle(t.Context(), crossseed.AddedTorrent{InstanceID: 1, Hashes: infohash.ParseAll([]string{"0000000000000000000000000000000000000001"})}).QueueFull
	}
	injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settler, nil), nil, nil, testBackendPool(instance))

	res, err := inject(context.Background(), t, injector, req)
	if err != nil {
		t.Fatalf("inject returned error: %v", err)
	}
	if res.Success || res.ErrorMessage == "" {
		t.Fatalf("expected a reported failure when the settle queue is full, got %+v", res)
	}
	if res.Class != crossseed.ClassAdded || !res.SettleQueueFull {
		t.Errorf("expected an added torrent that the full settle queue keeps paused, got %+v", res)
	}
	if len(manager.folderRenames) != 1 {
		t.Errorf("expected the folder rename to have been applied, got %+v", manager.folderRenames)
	}
}

func TestInjector_Inject_RegularAddSettleQueueFull(t *testing.T) {
	runningPartial := func(t *testing.T) (*models.Instance, *InjectRequest) {
		t.Helper()
		instance, req := discLayoutRequest(t)
		req.ParsedTorrent.Files = []TorrentFile{
			{Path: "Movie/movie.mkv", Size: 4},
			{Path: "Movie/extras.nfo", Size: 1, Offset: 4},
		}
		req.Searchee.Files = []*ScannedFile{{Path: "/tmp/movie.mkv", RelPath: "movie.mkv", Size: 4}}
		req.MatchResult = &MatchResult{
			MatchedFiles: []MatchedFilePair{{
				SearcheeFile: &ScannedFile{Path: "/tmp/movie.mkv", RelPath: "movie.mkv", Size: 4},
				TorrentFile:  TorrentFile{Path: "Movie/movie.mkv", Size: 4},
			}},
			UnmatchedTorrentFiles: []TorrentFile{{Path: "Movie/extras.nfo", Size: 1}},
			IsMatch:               true,
			IsPartialMatch:        true,
		}
		return instance, req
	}

	tests := []struct {
		name        string
		request     func(*testing.T) (*models.Instance, *InjectRequest)
		wantSuccess bool
	}{
		{name: "disc layout added paused reports failure", request: discLayoutRequest},
		{name: "running partial succeeds", request: runningPartial, wantSuccess: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			instance, req := tt.request(t)
			settle := &settleFake{}
			settler := settle.idle()
			for full := false; !full; {
				full = settler.Settle(t.Context(), crossseed.AddedTorrent{InstanceID: 1, Hashes: infohash.ParseAll([]string{"0000000000000000000000000000000000000001"})}).QueueFull
			}
			injector := NewInjector(nil, crossseed.NewAligner(nil), testAdder(&recordingTorrentManager{}, settler, nil), nil, nil, testBackendPool(instance))

			res, err := inject(t.Context(), t, injector, req)
			if err != nil {
				t.Fatalf("inject returned error: %v", err)
			}
			if res.Success != tt.wantSuccess || res.Success == (res.ErrorMessage != "") {
				t.Fatalf("result = %+v, want success %v", res, tt.wantSuccess)
			}
			if res.Class != crossseed.ClassAdded || res.SettleQueueFull == tt.wantSuccess {
				t.Fatalf("result = %+v, want class added and SettleQueueFull %v", res, !tt.wantSuccess)
			}
		})
	}
}

func TestInjector_Inject_AlignsFilesThenFolderToDisk(t *testing.T) {
	searcheeDir := filepath.Join(t.TempDir(), "Release Folder")
	if err := os.MkdirAll(searcheeDir, 0o755); err != nil {
		t.Fatalf("mkdir searchee: %v", err)
	}

	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}

	manager := &alignFakeManager{
		hash:  "deadbeef07000000000000000000000000000000",
		files: qbt.TorrentFiles{{Name: "Some.Release/movie.2020.mkv", Size: 8}},
	}
	settle := &settleFake{}
	injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.idle(), nil), nil, nil, testBackendPool(instance))

	req := &InjectRequest{
		InstanceID:   1,
		TorrentBytes: []byte("x"),
		ParsedTorrent: &ParsedTorrent{
			Name:        "Some.Release",
			InfoHash:    "deadbeef07000000000000000000000000000000",
			Files:       []TorrentFile{{Path: "Some.Release/movie.2020.mkv", Size: 8}},
			PieceLength: 16384,
		},
		Searchee: &Searchee{
			Name:  "Release Folder",
			Path:  searcheeDir,
			Files: []*ScannedFile{{Path: filepath.Join(searcheeDir, "Movie (2020).mkv"), RelPath: "Movie (2020).mkv", Size: 8}},
		},
		MatchResult: &MatchResult{
			MatchedFiles:   []MatchedFilePair{{SearcheeFile: &ScannedFile{RelPath: "Movie (2020).mkv", Size: 8}, TorrentFile: TorrentFile{Path: "Some.Release/movie.2020.mkv", Size: 8}}},
			IsMatch:        true,
			IsPerfectMatch: true,
		},
		SearchResult: &jackett.SearchResult{Indexer: "Test"},
		StartPaused:  false,
	}

	res, err := inject(context.Background(), t, injector, req)
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	if !res.Success {
		t.Fatalf("expected success, got %+v", res)
	}

	if len(manager.fileRenames) != 1 || manager.fileRenames[0] != [2]string{"Some.Release/movie.2020.mkv", "Some.Release/Movie (2020).mkv"} {
		t.Fatalf("expected one file rename inside the source root, got %+v", manager.fileRenames)
	}
	if len(manager.folderRenames) != 1 || manager.folderRenames[0] != [2]string{"Some.Release", "Release Folder"} {
		t.Fatalf("expected the folder rename to the on-disk name, got %+v", manager.folderRenames)
	}
	if want := []string{"file", "folder"}; !slices.Equal(manager.renameLog, want) {
		t.Fatalf("expected renames in order %v, got %v", want, manager.renameLog)
	}
	if names := manager.currentNames(); len(names) != 1 || names[0] != "Release Folder/Movie (2020).mkv" {
		t.Errorf("torrent file not aligned to on-disk layout, got %+v", names)
	}
	if len(settle.calls()) != 1 || settle.calls()[0] != "recheck" {
		t.Fatalf("expected a single recheck, got %+v", settle.calls())
	}
}

func TestInjector_Inject_StripsRootForLooseFileAndRenames(t *testing.T) {
	looseFile := filepath.Join(t.TempDir(), "Movie (2020).mkv")
	if err := os.WriteFile(looseFile, []byte("x"), 0o600); err != nil {
		t.Fatalf("write loose file: %v", err)
	}

	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}

	manager := &alignFakeManager{
		hash:  "deadbeef09000000000000000000000000000000",
		files: qbt.TorrentFiles{{Name: "movie.mkv", Size: 7}},
	}
	settle := &settleFake{}
	injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.idle(), nil), nil, nil, testBackendPool(instance))

	req := &InjectRequest{
		InstanceID:   1,
		TorrentBytes: []byte("x"),
		ParsedTorrent: &ParsedTorrent{
			Name:        "Some.Folder",
			InfoHash:    "deadbeef09000000000000000000000000000000",
			Files:       []TorrentFile{{Path: "Some.Folder/movie.mkv", Size: 7}},
			PieceLength: 16384,
		},
		Searchee: &Searchee{
			Name:  "Movie (2020)",
			Path:  looseFile,
			Files: []*ScannedFile{{Path: looseFile, RelPath: "Movie (2020).mkv", Size: 7}},
		},
		MatchResult: &MatchResult{
			MatchedFiles:   []MatchedFilePair{{SearcheeFile: &ScannedFile{RelPath: "Movie (2020).mkv", Size: 7}, TorrentFile: TorrentFile{Path: "Some.Folder/movie.mkv", Size: 7}}},
			IsMatch:        true,
			IsPerfectMatch: true,
		},
		SearchResult: &jackett.SearchResult{Indexer: "Test"},
		StartPaused:  false,
	}

	res, err := inject(context.Background(), t, injector, req)
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	if !res.Success {
		t.Fatalf("expected success, got %+v", res)
	}

	if manager.addOptions["contentLayout"] != "NoSubfolder" {
		t.Errorf("expected contentLayout=NoSubfolder, got %+v", manager.addOptions)
	}
	if manager.addOptions["paused"] != "true" || manager.addOptions["stopped"] != "true" {
		t.Errorf("expected paused+stopped add options, got %+v", manager.addOptions)
	}
	if len(manager.folderRenames) != 0 {
		t.Errorf("expected no folder rename when the root is stripped, got %+v", manager.folderRenames)
	}
	if len(manager.fileRenames) != 1 || manager.fileRenames[0] != [2]string{"movie.mkv", "Movie (2020).mkv"} {
		t.Fatalf("expected root-stripped file rename to on-disk name, got %+v", manager.fileRenames)
	}
	if names := manager.currentNames(); len(names) != 1 || names[0] != "Movie (2020).mkv" {
		t.Errorf("torrent file not aligned to on-disk name, got %+v", names)
	}
	if len(settle.calls()) != 1 || settle.calls()[0] != "recheck" {
		t.Fatalf("expected a single recheck, got %+v", settle.calls())
	}
}

func TestInjector_Inject_StripsRootForLooseFile_NoRenameNeeded(t *testing.T) {
	looseFile := filepath.Join(t.TempDir(), "Movie.mkv")
	if err := os.WriteFile(looseFile, []byte("x"), 0o600); err != nil {
		t.Fatalf("write loose file: %v", err)
	}

	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}

	manager := &alignFakeManager{
		hash:  "deadbeef10000000000000000000000000000000",
		files: qbt.TorrentFiles{{Name: "Movie.mkv", Size: 7}},
	}
	settle := &settleFake{}
	injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.idle(), nil), nil, nil, testBackendPool(instance))

	req := &InjectRequest{
		InstanceID:   1,
		TorrentBytes: []byte("x"),
		ParsedTorrent: &ParsedTorrent{
			Name:        "Some.Folder",
			InfoHash:    "deadbeef10000000000000000000000000000000",
			Files:       []TorrentFile{{Path: "Some.Folder/Movie.mkv", Size: 7}},
			PieceLength: 16384,
		},
		Searchee: &Searchee{
			Name:  "Movie",
			Path:  looseFile,
			Files: []*ScannedFile{{Path: looseFile, RelPath: "Movie.mkv", Size: 7}},
		},
		MatchResult: &MatchResult{
			MatchedFiles:   []MatchedFilePair{{SearcheeFile: &ScannedFile{RelPath: "Movie.mkv", Size: 7}, TorrentFile: TorrentFile{Path: "Some.Folder/Movie.mkv", Size: 7}}},
			IsMatch:        true,
			IsPerfectMatch: true,
		},
		SearchResult: &jackett.SearchResult{Indexer: "Test"},
		StartPaused:  false,
	}

	res, err := inject(context.Background(), t, injector, req)
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	if !res.Success {
		t.Fatalf("expected success, got %+v", res)
	}

	if manager.addOptions["contentLayout"] != "NoSubfolder" {
		t.Errorf("expected contentLayout=NoSubfolder, got %+v", manager.addOptions)
	}
	if manager.addOptions["paused"] == "true" {
		t.Errorf("expected no forced pause when the strip alone aligns, got %+v", manager.addOptions)
	}
	if len(manager.fileRenames) != 0 || len(manager.folderRenames) != 0 {
		t.Errorf("expected no renames, got files=%+v folders=%+v", manager.fileRenames, manager.folderRenames)
	}
	if len(settle.calls()) != 0 {
		t.Errorf("expected no recheck on the fast path, got %+v", settle.calls())
	}
}

func TestInjector_Inject_WaitsForTorrentVisibilityBeforeRenaming(t *testing.T) {
	searcheeDir := filepath.Join(t.TempDir(), "Release 01")
	if err := os.MkdirAll(searcheeDir, 0o755); err != nil {
		t.Fatalf("mkdir searchee: %v", err)
	}

	instance := &models.Instance{ID: 1, Name: "test", HasLocalFilesystemAccess: true}

	manager := &alignFakeManager{
		hash:              "deadbeef12000000000000000000000000000000",
		files:             qbt.TorrentFiles{{Name: "Linux.Distribution.Release.01/a.iso", Size: 4}},
		visibleAfterCalls: 5,
	}
	settle := &settleFake{}
	injector := NewInjector(nil, crossseed.NewAligner(manager), testAdder(manager, settle.idle(), nil), nil, nil, testBackendPool(instance))

	req := &InjectRequest{
		InstanceID:   1,
		TorrentBytes: []byte("x"),
		ParsedTorrent: &ParsedTorrent{
			Name:        "Linux.Distribution.Release.01",
			InfoHash:    "deadbeef12000000000000000000000000000000",
			Files:       []TorrentFile{{Path: "Linux.Distribution.Release.01/a.iso", Size: 4}},
			PieceLength: 16384,
		},
		Searchee: &Searchee{
			Name:  "Release 01",
			Path:  searcheeDir,
			Files: []*ScannedFile{{Path: filepath.Join(searcheeDir, "a.iso"), RelPath: "a.iso", Size: 4}},
		},
		MatchResult: &MatchResult{
			MatchedFiles:   []MatchedFilePair{{SearcheeFile: &ScannedFile{RelPath: "a.iso", Size: 4}, TorrentFile: TorrentFile{Path: "Linux.Distribution.Release.01/a.iso", Size: 4}}},
			IsMatch:        true,
			IsPerfectMatch: true,
		},
		SearchResult: &jackett.SearchResult{Indexer: "Test"},
		StartPaused:  false,
	}

	res, err := inject(context.Background(), t, injector, req)
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	if !res.Success {
		t.Fatalf("expected success once the torrent becomes visible, got %+v", res)
	}
	if len(manager.folderRenames) != 1 || manager.folderRenames[0] != [2]string{"Linux.Distribution.Release.01", "Release 01"} {
		t.Fatalf("expected folder rename after the torrent became visible, got %+v", manager.folderRenames)
	}
	if len(settle.calls()) != 1 || settle.calls()[0] != "recheck" {
		t.Fatalf("expected a single recheck, got %+v", settle.calls())
	}
}
