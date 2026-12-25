// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"math"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/linktree"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/pkg/infohash"
)

func TestHardlinkRecheckEstimatesEveryAffectedFile(t *testing.T) {
	const piece = 16384
	dir := t.TempDir()
	tracks := map[string][]byte{"01.flac": make([]byte, 2*piece), "02.flac": make([]byte, piece+4096)}
	require.NoError(t, os.Mkdir(filepath.Join(dir, "Daybreak"), 0o755))
	for name, content := range tracks {
		require.NoError(t, os.WriteFile(filepath.Join(dir, "Daybreak", name), content, 0o600))
	}
	tracks["cover.jpg"] = make([]byte, 512)
	data := buildMultiFileTorrent(t, "Daybreak", piece, tracks)
	meta, err := ParseTorrentMetadataWithInfo(data)
	require.NoError(t, err)
	files := slices.Clone(meta.Files)
	for i := range files {
		files[i].Priority = 1
	}
	files[1].Progress = .8
	files[2].Progress = 0
	const missing = 4096 + 512
	sync := &settleFake{
		polls:  polls(torrentAt(qbt.TorrentStateCheckingDl, 0, missing), torrentAt(qbt.TorrentStateStoppedDl, .9, missing)),
		files:  map[string]qbt.TorrentFiles{hash1: files},
		pieces: map[string][]qbt.PieceState{hash1: {2, 2, 2, 0}},
	}
	links := filepath.Join(dir, "links")
	instanceStore := &mockInstanceStore{instances: map[int]*models.Instance{1: {
		ID: 1, HasLocalFilesystemAccess: true, UseHardlinks: true, HardlinkBaseDir: links,
	}}}
	service := testService(t, Parts{
		Instances:   instanceStore,
		Sync:        &rootlessSavePathSyncManager{},
		Settler:     NewSettler(sync, nil),
		BackendPool: fsops.NewPool(instanceStore, local.NewBackend()),
	})
	result := realInjection(service).singleAdd.processHardlinkMode(withRecheckReporting(t.Context()), linkCheck(t, 1, hash1),
		CrossSeedCandidate{InstanceID: 1, titleRescue: true}, data, hash1, "Daybreak", &CrossSeedRequest{},
		&qbt.Torrent{Hash: v1hash, ContentPath: filepath.Join(dir, "Daybreak")}, "size", meta.Files, meta.Files[:2],
		&qbt.TorrentProperties{SavePath: dir}, "", "")
	require.True(t, result.Success, result.Result.Message)
	require.Len(t, service.settler.queue, 1)
	req := <-service.settler.queue
	pending := map[string]*pendingResume{recheckResumeKey(1, req.hash): req}
	for range 2 {
		service.settler.pollInstance(t.Context(), pending, 1, []infohash.Hash{req.hash})
	}

	r := newLibraryRunListRig(t)
	id := r.finishedRun(t, time.Now(), 1)
	history := r.svc.libraryRunHistory(&models.CrossSeedSearchRun{ID: id})
	history.Add(t.Context(), runhistory.Result{Reason: result.Result.Status, Recheck: result.Result.recheck})
	history.Close(t.Context())
	page, err := r.svc.SearchRunResults(t.Context(), id, runhistory.Query{})
	require.NoError(t, err)
	require.Len(t, page.Results, 1)
	row := page.Results[0]
	require.Equal(t, runhistory.Incomplete, row.Recheck)
	require.Equal(t, int64(missing), row.MissingBytes)
	require.Equal(t, &runhistory.RecoveryEstimate{
		KeptFiles: 1, KeptBytes: 2 * piece, CopyFiles: 1, CopyBytes: piece + 4096, PendingBytes: 512, SharedPiece: true,
	}, row.Recovery)
	require.Equal(t, []string{"recheck:" + hash1}, sync.actions)
	require.Equal(t, 1, sync.fileReads)
	for _, file := range meta.Files[:2] {
		source, err := os.Stat(filepath.Join(dir, filepath.FromSlash(file.Name)))
		require.NoError(t, err)
		target, err := os.Stat(filepath.Join(links, filepath.FromSlash(file.Name)))
		require.NoError(t, err)
		require.True(t, os.SameFile(source, target))
	}
	require.NoFileExists(t, filepath.Join(links, "Daybreak", "cover.jpg"))
}

func TestRecoveryRequiresNewLocalHardlinks(t *testing.T) {
	files := qbt.TorrentFiles{{Name: "Track.flac", Size: 16384}}
	localInstance := &models.Instance{HasLocalFilesystemAccess: true}
	tree := &linktree.Tree{Kind: linktree.Hardlink, Files: []linktree.LinkedFile{{TorrentPath: files[0].Name, Created: true}}}
	facts := &AddFacts{LinkedPaths: map[string]struct{}{files[0].Name: {}}}
	require.NotEmpty(t, facts.localHardlinks(tree, localInstance, nil, files))
	require.Nil(t, facts.localHardlinks(tree, localInstance, &candidateRoute{}, files))
	require.Nil(t, facts.localHardlinks(tree, &models.Instance{}, nil, files))
	facts.PoolMember = true
	require.Nil(t, facts.localHardlinks(tree, localInstance, nil, files))
	facts.PoolMember = false
	tree.Kind = linktree.Reflink
	require.Nil(t, facts.localHardlinks(tree, localInstance, nil, files))
	tree.Kind, tree.Files[0].Created = linktree.Hardlink, false
	require.Nil(t, facts.localHardlinks(tree, localInstance, nil, files))
	tree.Files[0] = linktree.LinkedFile{TorrentPath: "Other.flac", Created: true}
	require.Nil(t, facts.localHardlinks(tree, localInstance, nil, files))
	tree.Files = nil
	require.Nil(t, facts.localHardlinks(tree, localInstance, nil, files))
}

func TestRecoveryCountsWholeFilesOnceAndKeepsTheFirstBlocker(t *testing.T) {
	files := qbt.TorrentFiles{
		{Name: "A.flac", Size: 40, PieceRange: []int{0, 2}, Priority: 1, Progress: .4},
		{Name: "B.flac", Size: 32, PieceRange: []int{2, 4}, Priority: 1, Progress: .5},
		{Name: "cover.jpg", Size: 8, PieceRange: []int{4, 4}, Priority: 1},
		{Name: "C.flac", Size: 16, PieceRange: []int{5, 5}, Priority: 1, Progress: 1},
	}
	pieces := []qbt.PieceState{2, 0, 0, 2, 0, 2}
	linked := map[string]struct{}{"A.flac": {}, "B.flac": {}, "C.flac": {}}
	check := assessLinkedFiles(files, pieces, linked, recoveryLayout(files))
	require.True(t, check.confirmedMismatch)
	require.Equal(t, "A.flac", check.blockedLinkedFile)
	require.Equal(t, &runhistory.RecoveryEstimate{
		KeptFiles: 1, KeptBytes: 16, CopyFiles: 2, CopyBytes: 72, PendingBytes: 8, SharedPiece: true,
	}, check.estimate)

	sync := &settleFake{
		files:  map[string]qbt.TorrentFiles{hash1: files},
		pieces: map[string][]qbt.PieceState{hash1: pieces},
	}
	settler := NewSettler(sync, nil)
	req := &pendingResume{hash: mustParseHash(t, hash1), linkedPaths: linked, recovery: recoveryLayout(files), budgetBytes: new(int64(48))}
	stopped := torrentAt(qbt.TorrentStateStoppedDl, .5, 48)
	require.False(t, settler.pendingResumeSatisfied(t.Context(), 1, req, *stopped))
	status, estimate := settler.recheckStatus(t.Context(), req, *stopped)
	require.Equal(t, runhistory.ContentMismatch, status)
	require.Equal(t, check.estimate, estimate)
	require.Equal(t, 1, sync.fileReads)
	stopped.AmountLeft = 80
	_, estimate = settler.recheckStatus(t.Context(), req, *stopped)
	require.Equal(t, check.estimate, estimate, "the download can fill both copies and the missing cover")
	for _, left := range []int64{0, 81} {
		stopped.AmountLeft = left
		_, estimate = settler.recheckStatus(t.Context(), req, *stopped)
		require.Nil(t, estimate)
	}

	files[0].Progress = 1
	check = assessLinkedFiles(files, pieces, linked, recoveryLayout(files))
	require.Nil(t, check.estimate, "file progress disagrees with the missing pieces")
	require.Equal(t, "B.flac", check.blockedLinkedFile, "the next incomplete link still blocks resume")
	require.Equal(t, int64(16), check.blockedLinkedBytes)
}

func TestRecoveryNeedsConsistentRecheckEvidence(t *testing.T) {
	track := qbt.TorrentFile{Name: "Track", Size: 16, PieceRange: []int{0, 0}, Priority: 1, Progress: 1}
	cover := qbt.TorrentFile{Name: "Cover", Size: 8, PieceRange: []int{1, 1}, Priority: 1}
	files := qbt.TorrentFiles{track, cover}
	linked := map[string]struct{}{track.Name: {}}
	pieces := []qbt.PieceState{2, 0}
	layout := recoveryLayout(files)
	check := assessLinkedFiles(files, pieces, linked, layout)
	require.Empty(t, check.blockedLinkedFile)
	require.Equal(t, &runhistory.RecoveryEstimate{KeptFiles: 1, KeptBytes: 16, PendingBytes: 8}, check.estimate)
	require.Nil(t, assessLinkedFiles(files, pieces, linked, nil).estimate)
	require.Nil(t, assessLinkedFiles(files, pieces, nil, layout).estimate)
	require.Nil(t, assessLinkedFiles(files, pieces, map[string]struct{}{"X": {}}, layout).estimate)
	require.Nil(t, assessLinkedFiles(files, []qbt.PieceState{2, 1}, linked, layout).estimate)
	require.Nil(t, assessLinkedFiles(files, []qbt.PieceState{2, 2}, linked, layout).estimate)
	require.Nil(t, assessLinkedFiles(files, []qbt.PieceState{2}, linked, layout).estimate)
	require.Nil(t, assessLinkedFiles(files, []qbt.PieceState{2, 0, 0}, linked, layout).estimate)
	for _, tt := range []struct {
		name   string
		change func(*qbt.TorrentFile)
	}{
		{"renamed", func(f *qbt.TorrentFile) { f.Name = "Changed" }},
		{"resized", func(f *qbt.TorrentFile) { f.Size++ }},
		{"different boundary", func(f *qbt.TorrentFile) { f.PieceRange = []int{0, 1} }},
		{"skipped", func(f *qbt.TorrentFile) { f.Priority = 0 }},
		{"stale progress", func(f *qbt.TorrentFile) { f.Progress = 1 }},
	} {
		t.Run(tt.name, func(t *testing.T) {
			changed := slices.Clone(files)
			tt.change(&changed[1])
			require.Nil(t, assessLinkedFiles(changed, pieces, linked, layout).estimate)
		})
	}

	files[1].Size = 0
	require.False(t, layout.matches(files, len(pieces)))
	files[1].Size = math.MaxInt64 - track.Size
	require.True(t, layout.matches(files, len(pieces)))
	files[1].Size++
	require.False(t, layout.matches(files, len(pieces)))
}
