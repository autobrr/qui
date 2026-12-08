// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type fileReadRecorder struct {
	*tierSyncManager
	asked map[string]bool
}

func (r *fileReadRecorder) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	for _, hash := range hashes {
		r.asked[hash] = true
	}
	return r.tierSyncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
}

func TestAKeptDeleteMatchIndexAnswersAsANewOneAfterTheTorrentsChange(t *testing.T) {
	t.Parallel()

	const movie = "Quiet.Coast.2020.1080p.BluRay.x264-GRP"
	dataDir, otherDir := t.TempDir(), t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dataDir, movie+".mkv"), []byte("movie"), 0o600))
	files := qbt.TorrentFiles{{Name: movie + ".mkv", Size: 5}}
	at := func(instanceID int, hash, name, dir string) qbittorrent.CrossInstanceTorrentView {
		return withTotalSize(crossMatchTorrent(instanceID, hash, name, dir, filepath.Join(dir, movie+".mkv"), files)).view
	}

	svc, sm := deleteMatchService(t)
	for _, hash := range []string{crossA, crossC, crossD, crossE, crossF} {
		sm.files[hash] = files
	}
	sm.candidates[1] = []qbittorrent.CrossInstanceTorrentView{
		at(1, crossA, movie, dataDir),
		at(1, crossC, movie, dataDir),
		at(1, crossE, "Quiet Coast (2020)", otherDir),
	}
	recorder := &fileReadRecorder{tierSyncManager: sm, asked: make(map[string]bool)}
	svc.syncManager = recorder
	svc.instanceStore = newOrderedInstanceStore(
		&models.Instance{ID: 1, Name: "home", IsActive: true, HasLocalFilesystemAccess: true},
		&models.Instance{ID: 2, Name: "second", IsActive: true, HasLocalFilesystemAccess: true},
	)
	svc.backendPool = fsops.NewPool(svc.instanceStore, local.NewBackend())
	finder := svc.KeepDeleteMatchIndex()
	find := func(f deleteMatchLookup) map[string]string {
		t.Helper()
		res, err := f.FindDeleteMatches(t.Context(), map[int][]string{1: {crossA}})
		require.NoError(t, err)
		tiers := make(map[string]string, len(res.Matches))
		for _, m := range res.Matches {
			tiers[strconv.Itoa(m.InstanceID)+"/"+m.Hash] = m.MatchType
		}
		return tiers
	}
	require.Equal(t, map[string]string{"1/" + crossC: matchTypeContentPath}, find(finder))

	for _, step := range []struct {
		name   string
		change func()
		want   map[string]string
	}{
		{
			name: "the cross-seed leaves",
			change: func() {
				sm.candidates[1] = []qbittorrent.CrossInstanceTorrentView{sm.candidates[1][0], sm.candidates[1][2]}
			},
			want: map[string]string{},
		},
		{
			name: "a cross-seed arrives on the source",
			change: func() {
				sm.candidates[1] = append(sm.candidates[1], at(1, crossF, movie, dataDir))
			},
			want: map[string]string{"1/" + crossF: matchTypeContentPath},
		},
		{
			name:   "another instance gets a torrent of the same file",
			change: func() { sm.candidates[2] = []qbittorrent.CrossInstanceTorrentView{at(2, crossD, movie, dataDir)} },
			want:   map[string]string{"1/" + crossF: matchTypeContentPath, "2/" + crossD: matchTypeContentPath},
		},
		{
			name: "a copy moves into the folder of the file",
			change: func() {
				moved := slices.Clone(sm.candidates[1])
				moved[1] = at(1, crossE, "Quiet Coast (2020)", dataDir)
				sm.candidates[1] = moved
			},
			want: map[string]string{
				"1/" + crossF: matchTypeContentPath, "2/" + crossD: matchTypeContentPath, "1/" + crossE: matchTypeContentPath,
			},
		},
	} {
		step.change()
		clear(recorder.asked)
		require.Equal(t, step.want, find(finder), step.name)
		require.False(t, recorder.asked[crossC], "%s: the finder read the files of a torrent that left", step.name)
		require.Equal(t, find(svc), find(finder), "%s: the Service answers the same", step.name)
	}
}

type deleteMatchLookup interface {
	FindDeleteMatches(ctx context.Context, selection map[int][]string) (*DeleteMatchesResponse, error)
}
