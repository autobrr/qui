// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type fileReadRecorder struct {
	*tierSyncManager
	asked   map[string]bool
	offline int
}

func (r *fileReadRecorder) GetCachedInstanceTorrents(ctx context.Context, instanceID int) ([]qbittorrent.CrossInstanceTorrentView, error) {
	if instanceID == r.offline {
		return nil, errors.New("instance unreachable")
	}
	return r.tierSyncManager.GetCachedInstanceTorrents(ctx, instanceID)
}

func (r *fileReadRecorder) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	for _, hash := range hashes {
		r.asked[hash] = true
	}
	return r.tierSyncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
}

type deleteMatchLookup interface {
	FindDeleteMatches(ctx context.Context, selection map[int][]string) (*DeleteMatchesResponse, error)
}

type deleteAnswer struct {
	tiers     map[string]string
	unchecked []UncheckedInstance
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
	without := func(views []qbittorrent.CrossInstanceTorrentView, hash string) []qbittorrent.CrossInstanceTorrentView {
		return slices.DeleteFunc(slices.Clone(views), func(v qbittorrent.CrossInstanceTorrentView) bool { return v.Hash == hash })
	}
	moved := func(views []qbittorrent.CrossInstanceTorrentView, view qbittorrent.CrossInstanceTorrentView) []qbittorrent.CrossInstanceTorrentView {
		return append(without(views, view.Hash), view)
	}

	svc, sm := deleteMatchService(t)
	for _, hash := range []string{crossA, crossC, crossD, crossE, crossF, crossH} {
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
	find := func(f deleteMatchLookup) deleteAnswer {
		t.Helper()
		res, err := f.FindDeleteMatches(t.Context(), map[int][]string{1: {crossA}})
		require.NoError(t, err)
		tiers := make(map[string]string, len(res.Matches))
		for _, m := range res.Matches {
			tiers[strconv.Itoa(m.InstanceID)+"/"+m.Hash] = m.MatchType
		}
		return deleteAnswer{tiers: tiers, unchecked: res.Unchecked}
	}
	require.Equal(t, map[string]string{"1/" + crossC: matchTypeContentPath}, find(finder).tiers)

	offline := []UncheckedInstance{{InstanceID: 2, InstanceName: "second", Reason: UncheckedOffline}}
	for _, step := range []struct {
		name      string
		change    func()
		want      map[string]string
		unchecked []UncheckedInstance
	}{
		{
			name:   "the cross-seed leaves",
			change: func() { sm.candidates[1] = without(sm.candidates[1], crossC) },
			want:   map[string]string{},
		},
		{
			name:   "a cross-seed arrives on the source",
			change: func() { sm.candidates[1] = append(slices.Clone(sm.candidates[1]), at(1, crossF, movie, dataDir)) },
			want:   map[string]string{"1/" + crossF: matchTypeContentPath},
		},
		{
			name: "another instance gets two torrents of the same file",
			change: func() {
				sm.candidates[2] = []qbittorrent.CrossInstanceTorrentView{at(2, crossD, movie, dataDir), at(2, crossH, movie, dataDir)}
			},
			want: map[string]string{"1/" + crossF: matchTypeContentPath, "2/" + crossD: matchTypeContentPath, "2/" + crossH: matchTypeContentPath},
		},
		{
			name:   "a copy moves into the folder of the file",
			change: func() { sm.candidates[1] = moved(sm.candidates[1], at(1, crossE, "Quiet Coast (2020)", dataDir)) },
			want: map[string]string{
				"1/" + crossF: matchTypeContentPath, "1/" + crossE: matchTypeContentPath,
				"2/" + crossD: matchTypeContentPath, "2/" + crossH: matchTypeContentPath,
			},
		},
		{
			name:   "a torrent leaves the other instance",
			change: func() { sm.candidates[2] = without(sm.candidates[2], crossD) },
			want:   map[string]string{"1/" + crossF: matchTypeContentPath, "1/" + crossE: matchTypeContentPath, "2/" + crossH: matchTypeContentPath},
		},
		{
			name:   "a torrent of the other instance moves out of the folder",
			change: func() { sm.candidates[2] = moved(sm.candidates[2], at(2, crossH, movie, otherDir)) },
			want:   map[string]string{"1/" + crossF: matchTypeContentPath, "1/" + crossE: matchTypeContentPath},
		},
		{
			name: "the other instance goes offline",
			change: func() {
				sm.candidates[2] = append(slices.Clone(sm.candidates[2]), at(2, crossD, movie, dataDir))
				recorder.offline = 2
			},
			want:      map[string]string{"1/" + crossF: matchTypeContentPath, "1/" + crossE: matchTypeContentPath},
			unchecked: offline,
		},
		{
			name:   "the other instance comes back",
			change: func() { recorder.offline = 0 },
			want:   map[string]string{"1/" + crossF: matchTypeContentPath, "1/" + crossE: matchTypeContentPath, "2/" + crossD: matchTypeContentPath},
		},
	} {
		step.change()
		clear(recorder.asked)
		got := find(finder)
		require.Equal(t, step.want, got.tiers, step.name)
		require.Equal(t, append([]UncheckedInstance{}, step.unchecked...), got.unchecked, step.name)
		require.False(t, recorder.asked[crossC], "%s: the finder read the files of a torrent that left", step.name)
		require.Equal(t, find(svc), got, "%s: the Service answers the same", step.name)
	}
}

type laterFiles struct {
	*tierSyncManager
	empty map[string]int
}

func (l *laterFiles) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	files, err := l.tierSyncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
	for hash := range files {
		if l.empty[hash] > 0 {
			l.empty[hash]--
			delete(files, hash)
		}
	}
	return files, err
}

type seasonFolderRig struct {
	svc         *Service
	sm          *tierSyncManager
	files       *laterFiles
	finder      *DeleteMatchFinder
	folder      crossMatchFixture
	packDir     string
	folderDir   string
	folderFiles qbt.TorrentFiles
}

const kaijuEpisode = "Kaiju Squad (2020) - S02E%02d - Episode (1080p AMZN WEB-DL x265 10bit EAC3 5.1 - GRP).mkv"

func newSeasonFolderRig(t *testing.T, folderOn int, addedOn time.Time) *seasonFolderRig {
	t.Helper()
	const pack = "Kaiju Squad (2020) S02 (1080p AMZN WEB-DL x265 10bit EAC3 5.1 - GRP)"
	root := t.TempDir()
	r := &seasonFolderRig{packDir: filepath.Join(root, "a", pack), folderDir: filepath.Join(root, "b", "Season 2")}
	require.NoError(t, os.MkdirAll(r.packDir, 0o755))
	require.NoError(t, os.MkdirAll(r.folderDir, 0o755))
	var packFiles qbt.TorrentFiles
	for i := 1; i <= 2; i++ {
		name := fmt.Sprintf(kaijuEpisode, i)
		require.NoError(t, os.WriteFile(filepath.Join(r.packDir, name), []byte(fmt.Sprintf("episode %d", i)), 0o600))
		require.NoError(t, os.Link(filepath.Join(r.packDir, name), filepath.Join(r.folderDir, name)))
		packFiles = append(packFiles, qbt.TorrentFile{Name: pack + "/" + name, Size: 9})
		r.folderFiles = append(r.folderFiles, qbt.TorrentFile{Name: "Season 2/" + name, Size: 9})
	}
	source := withTotalSize(crossMatchTorrent(1, crossA, pack, filepath.Dir(r.packDir), r.packDir, packFiles))
	r.folder = withTotalSize(crossMatchTorrent(folderOn, crossB, "Season 2", filepath.Dir(r.folderDir), r.folderDir, r.folderFiles))
	r.folder.view.AddedOn = addedOn.Unix()

	r.svc, r.sm = deleteMatchService(t, source, r.folder)
	r.svc.instanceStore = newOrderedInstanceStore(
		&models.Instance{ID: 1, Name: "home", IsActive: true, HasLocalFilesystemAccess: true},
		&models.Instance{ID: 2, Name: "second", IsActive: true, HasLocalFilesystemAccess: true},
	)
	r.svc.backendPool = fsops.NewPool(r.svc.instanceStore, local.NewBackend())
	r.files = &laterFiles{tierSyncManager: r.sm, empty: make(map[string]int)}
	r.svc.syncManager = r.files
	r.svc.settingsSource = fixedSettings{settings: models.DefaultCrossSeedAutomationSettings()}
	r.finder = r.svc.KeepDeleteMatchIndex()
	return r
}

func (r *seasonFolderRig) find(t *testing.T, f deleteMatchLookup) map[string]string {
	t.Helper()
	res, err := f.FindDeleteMatches(t.Context(), map[int][]string{1: {crossA}})
	require.NoError(t, err)
	return matchedTiers(res.Matches)
}

func TestAKeptDeleteMatchIndexReadsTheFilesOfASeasonFolderAgainAsANewOneDoes(t *testing.T) {
	t.Parallel()

	r := newSeasonFolderRig(t, 1, time.Now())
	svc, sm, files, finder := r.svc, r.sm, r.files, r.finder
	files.empty[crossB] = 1

	linked := map[string]string{crossB: matchTypeHardlink}
	require.Empty(t, r.find(t, finder), "the first read of the folder found no files")
	require.Equal(t, linked, r.find(t, finder))
	require.Equal(t, r.find(t, svc), r.find(t, finder))

	svc.forgetLocalRead(1, crossB)
	files.empty[crossB] = 100
	require.Empty(t, r.find(t, finder), "the read of the folder is gone")
	require.Empty(t, r.find(t, svc))
	files.empty[crossB] = 0
	require.Equal(t, linked, r.find(t, finder))

	var renamed qbt.TorrentFiles
	for i := 1; i <= 2; i++ {
		name := fmt.Sprintf("Harbor Watch (2019) - S02E%02d - Episode (1080p AMZN WEB-DL x265 10bit EAC3 5.1 - GRP).mkv", i)
		require.NoError(t, os.Link(filepath.Join(r.packDir, fmt.Sprintf(kaijuEpisode, i)), filepath.Join(r.folderDir, name)))
		renamed = append(renamed, qbt.TorrentFile{Name: "Season 2/" + name, Size: 9})
	}
	sm.files[crossB] = renamed
	svc.forgetLocalRead(1, crossB)
	require.Empty(t, r.find(t, finder), "the folder now reads as another show")
	require.Equal(t, r.find(t, svc), r.find(t, finder))
}

func TestAKeptDeleteMatchIndexReadsAReAddedSeasonFolderAsANewOneDoes(t *testing.T) {
	t.Parallel()

	for _, folderOn := range []int{1, 2} {
		t.Run("folder on instance "+strconv.Itoa(folderOn), func(t *testing.T) {
			t.Parallel()

			r := newSeasonFolderRig(t, folderOn, time.Now().Add(-time.Hour))
			r.find(t, r.finder)
			torrent := *r.folder.view.Torrent
			torrent.AddedOn = time.Now().Unix()
			view := *r.folder.view.TorrentView
			view.Torrent = &torrent
			readded := r.folder.view
			readded.TorrentView = &view
			r.sm.candidates[folderOn] = slices.DeleteFunc(slices.Clone(r.sm.candidates[folderOn]),
				func(v qbittorrent.CrossInstanceTorrentView) bool { return v.Hash == crossB })
			r.sm.candidates[folderOn] = append(r.sm.candidates[folderOn], readded)
			r.svc.forgetLocalRead(folderOn, crossB)
			r.files.empty[crossB] = 1

			got := r.find(t, r.finder)
			_, read := r.svc.localReadMemo.filesRead(folderOn, readded.Torrent)
			require.True(t, read, "the first read of the folder added again found no files, and the next one found them")
			require.Equal(t, r.find(t, r.svc), got)
		})
	}
}
