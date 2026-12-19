// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

const rigTick = 250 * time.Millisecond

const rigKeptWait = 2*rigTick + 500*time.Millisecond

const (
	hashA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	hashB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	hashC = "cccccccccccccccccccccccccccccccccccccccc"
)

type triggerRig struct {
	t          *testing.T
	root       string
	stub       *qbtstub.Server
	sm         *SyncManager
	instanceID int
	instances  *models.InstanceStore
}

func newTriggerRig(t *testing.T) *triggerRig {
	root := t.TempDir()
	r := &triggerRig{t: t, root: root, stub: qbtstub.New(t, filepath.Join(root, "torrents"))}
	r.stub.AddCategory("tv", "")
	r.stub.AddCategory("movies", "")
	for _, dir := range []string{"torrents/incomplete", "torrents/tv", "torrents/movies", "torrents/qui-links"} {
		require.NoError(t, os.MkdirAll(r.p(dir), 0o755))
	}

	db := testdb.NewMigratedSQLite(t, "qbittorrent-folder-cleanup-triggers")
	instanceStore, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instanceStore.Create(t.Context(), "test", r.stub.URL, "", "", nil, nil, false, new(true))
	require.NoError(t, err)
	baseDir := r.p("torrents/qui-links")
	_, err = instanceStore.Update(t.Context(), instance.ID, instance.Name, r.stub.URL, "", "", nil, nil,
		&models.InstanceUpdateParams{HardlinkBaseDir: &baseDir})
	require.NoError(t, err)
	r.instanceID = instance.ID
	r.instances = instanceStore

	client, err := NewClientWithTimeout(instance.ID, r.stub.URL, "", "", "", nil, nil, false, time.Second, time.Second)
	require.NoError(t, err)
	t.Cleanup(client.optimisticUpdates.Close)

	r.sm = NewSyncManager(&ClientPool{instanceStore: instanceStore, clients: map[int]*Client{instance.ID: client}}, nil)
	fc := NewFolderCleanup(fsops.NewPool(instanceStore, local.NewBackend()), r.sm, &fakeIgnores{})
	fc.tick = rigTick
	fc.Start(t.Context())
	t.Cleanup(fc.Stop)
	r.sm.SetFolderCleanup(fc)
	return r
}

func (r *triggerRig) p(rel string) string { return filepath.Join(r.root, filepath.FromSlash(rel)) }

func (r *triggerRig) add(torrents ...qbtstub.Torrent) {
	for _, t := range torrents {
		r.stub.Add(t)
	}
	client, err := r.sm.clientPool.GetClientOffline(r.t.Context(), r.instanceID)
	require.NoError(r.t, err)
	require.NoError(r.t, client.SyncOwner().Sync(r.t.Context()))
}

func (r *triggerRig) requireGone(rel string) {
	r.t.Helper()
	require.Eventually(r.t, func() bool {
		_, err := os.Lstat(r.p(rel))
		return err != nil
	}, 5*time.Second, 20*time.Millisecond, "%s must be removed", rel)
}

func (r *triggerRig) requireKept(rels ...string) {
	r.t.Helper()
	time.Sleep(rigKeptWait)
	for _, rel := range rels {
		require.DirExists(r.t, r.p(rel))
	}
}

func (r *triggerRig) perRelease(hash, category string) qbtstub.Torrent {
	return qbtstub.Torrent{Hash: hash, Name: "Show.S01E01-GRP", SavePath: r.p("torrents/tv/Show.S01E01-GRP"),
		Category: category, Layout: qbtstub.NoRootFolder, Files: []string{"Show.S01E01.mkv"}}
}

func TestFolderCleanupTriggerKeepsMonitoredFolders(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.stub.ScanDirs = map[string]any{r.p("torrents/watch"): 0, r.p("media/watch"): r.p("torrents/from-watch")}
	watched := r.perRelease(hashA, "")
	watched.SavePath = r.p("torrents/watch/Show.S01E01-GRP")
	custom := r.perRelease(hashB, "")
	custom.SavePath = r.p("torrents/from-watch/Show.S01E01-GRP")
	r.add(watched, custom)

	require.NoError(t, r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashA, hashB}, true, Actor{Kind: ActorUser}))
	r.requireGone("torrents/watch/Show.S01E01-GRP")
	r.requireGone("torrents/from-watch/Show.S01E01-GRP")
	r.requireKept("torrents/watch", "torrents/from-watch")
}

func TestFolderCleanupTriggerReadsPreferencesFresh(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	client, err := r.sm.clientPool.GetClientOffline(t.Context(), r.instanceID)
	require.NoError(t, err)
	_, err = client.GetAppPreferences(t.Context())
	require.NoError(t, err)

	r.stub.SetDefaultSavePath(r.p("torrents/new"))
	r.add(qbtstub.Torrent{Hash: hashA, Name: "Rel", SavePath: r.p("torrents/new"), Layout: qbtstub.RootFolder, Files: []string{"a.mkv"}})

	require.NoError(t, r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashA}, true, Actor{Kind: ActorUser}))
	r.requireGone("torrents/new/Rel")
	r.requireKept("torrents/new")
}

func TestFolderCleanupViewRequestsDoNotGrowWithTorrents(t *testing.T) {
	t.Parallel()
	requests := func(hashes ...string) map[string]int {
		r := newTriggerRig(t)
		for _, hash := range hashes {
			r.add(qbtstub.Torrent{Hash: hash, Name: hash[:4], SavePath: r.p("torrents/tv"), Layout: qbtstub.RootFolder, Files: []string{"a.mkv"}})
		}
		ctx := t.Context()
		count := func(call func() error) int {
			before := r.stub.Requests()
			require.NoError(t, call())
			return r.stub.Requests() - before
		}
		return map[string]int{
			"liveTorrents": count(func() error { _, err := r.sm.liveTorrents(ctx, r.instanceID); return err }),
			"ownRows":      count(func() error { _, err := r.sm.ownRows(ctx, r.instanceID, hashes); return err }),
			"InstanceFolders": count(func() error {
				_, err := r.sm.InstanceFolders(ctx, fsops.HostPaths, r.instanceID)
				return err
			}),
		}
	}
	require.Equal(t, requests(hashA), requests(hashA, hashB, hashC))
}

func TestFolderCleanupTriggerBulkDeleteWithFiles(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"))

	require.NoError(t, r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashA}, true, Actor{Kind: ActorUser}))
	r.requireGone("torrents/tv/Show.S01E01-GRP")
	require.DirExists(t, r.p("torrents/tv"))
}

func TestFolderCleanupTriggerDeleteWithFirstFileMissing(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(qbtstub.Torrent{Hash: hashA, Name: "Show.S01E01-GRP", SavePath: r.p("torrents/tv/Show.S01E01-GRP"), Category: "tv",
		Layout: qbtstub.NoRootFolder, Files: []string{"Show.S01E01.nfo", "Sample/sample.mkv", "Show.S01E01.mkv"}})
	require.NoError(t, os.Remove(r.p("torrents/tv/Show.S01E01-GRP/Show.S01E01.nfo")))

	require.NoError(t, r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashA}, true, Actor{Kind: ActorUser}))
	r.requireGone("torrents/tv/Show.S01E01-GRP")
	require.DirExists(t, r.p("torrents/tv"))
}

func TestFolderCleanupTriggerBulkDeleteKeepsFiles(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"))

	require.NoError(t, r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashA}, false, Actor{Kind: ActorUser}))
	require.FileExists(t, r.p("torrents/tv/Show.S01E01-GRP/Show.S01E01.mkv"))
	require.NoError(t, os.Remove(r.p("torrents/tv/Show.S01E01-GRP/Show.S01E01.mkv")))
	r.requireKept("torrents/tv/Show.S01E01-GRP")
}

func TestFolderCleanupTriggerRunsAfterRequestCancellation(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"))

	ctx, cancel := context.WithCancel(t.Context())
	require.NoError(t, r.sm.DeleteTorrents(ctx, r.instanceID, []string{hashA}, true, Actor{Kind: ActorUser}))
	cancel()
	r.requireGone("torrents/tv/Show.S01E01-GRP")
}

func TestFolderCleanupTriggerSetLocation(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"))

	require.NoError(t, r.sm.SetLocation(t.Context(), r.instanceID, []string{hashA}, r.p("torrents/movies"), userActor))
	r.requireGone("torrents/tv/Show.S01E01-GRP")
	require.FileExists(t, r.p("torrents/movies/Show.S01E01.mkv"))
}

func TestFolderCleanupTriggerSetCategory(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(qbtstub.Torrent{Hash: hashA, Name: "Show", SavePath: r.p("torrents/tv"), Category: "tv", AutoTMM: true,
		Layout: qbtstub.NoRootFolder, Files: []string{"Show/Show.S01E01.mkv"}})

	require.NoError(t, r.sm.SetCategory(t.Context(), r.instanceID, []string{hashA}, "movies", userActor))
	r.requireGone("torrents/tv/Show")
	require.DirExists(t, r.p("torrents/tv"))
	require.FileExists(t, r.p("torrents/movies/Show/Show.S01E01.mkv"))
}

func TestFolderCleanupTriggerEnableATM(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "movies"))

	require.NoError(t, r.sm.SetAutoTMM(t.Context(), r.instanceID, []string{hashA}, true, userActor))
	r.requireGone("torrents/tv/Show.S01E01-GRP")
	require.FileExists(t, r.p("torrents/movies/Show.S01E01.mkv"))
}

func TestFolderCleanupTriggerDisableATMIsNotATrigger(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "movies"))

	require.NoError(t, r.sm.SetAutoTMM(t.Context(), r.instanceID, []string{hashA}, false, userActor))
	r.stub.DeleteElsewhere(hashA)
	r.requireKept("torrents/tv/Show.S01E01-GRP")
}

func TestFolderCleanupTriggerEditCategory(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.stub.AddCategory("archive", r.p("torrents/old/archive"))
	r.add(
		qbtstub.Torrent{Hash: hashA, Name: "A", SavePath: r.p("torrents/old/archive"), Category: "archive", AutoTMM: true,
			Layout: qbtstub.NoRootFolder, Files: []string{"A/a.mkv"}},
		qbtstub.Torrent{Hash: hashB, Name: "B", SavePath: r.p("torrents/old/archive"), Category: "archive", AutoTMM: true,
			Layout: qbtstub.RootFolder, Files: []string{"b.mkv"}},
		qbtstub.Torrent{Hash: hashC, Name: "C", SavePath: r.p("torrents/manual/C-GRP"), Category: "archive",
			Layout: qbtstub.NoRootFolder, Files: []string{"c.mkv"}},
	)

	require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "archive", r.p("torrents/new"), userActor))
	r.requireGone("torrents/old")
	require.FileExists(t, r.p("torrents/new/A/a.mkv"))
	require.FileExists(t, r.p("torrents/new/B/b.mkv"))
	require.FileExists(t, r.p("torrents/manual/C-GRP/c.mkv"))
}

func TestEditCategoryKeepsTheDownloadPath(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		option *qbt.CategoryDownloadPath
	}{
		{name: "own path", option: &qbt.CategoryDownloadPath{Enabled: true, Path: "/data/incomplete/archive"}},
		{name: "turned off", option: &qbt.CategoryDownloadPath{}},
		{name: "inherited", option: nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.AddCategory("archive", r.p("torrents/old/archive"))
			r.stub.SetCategoryDownloadPath("archive", tc.option)
			require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "archive", r.p("torrents/new"), userActor))
			require.Equal(t, tc.option, r.stub.CategoryDownloadPath("archive"))
		})
	}
}

func TestEditCategoryReadsTheDownloadPathFresh(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.stub.AddCategory("archive", r.p("torrents/old/archive"))
	r.stub.SetCategoryDownloadPath("archive", &qbt.CategoryDownloadPath{Enabled: true, Path: "/data/incomplete/archive"})
	r.add()
	r.stub.SetCategoryDownloadPath("archive", nil)
	require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "archive", r.p("torrents/new"), userActor))
	require.Nil(t, r.stub.CategoryDownloadPath("archive"))
}

func TestEditCategoryAcceptsAnEditThatChangesNothing(t *testing.T) {
	t.Parallel()
	option := &qbt.CategoryDownloadPath{Enabled: true, Path: "/data/incomplete/archive"}
	for _, path := range []string{"torrents/old/archive", "torrents/old/archive/"} {
		t.Run(path, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.AddCategory("archive", r.p("torrents/old/archive"))
			r.stub.SetCategoryDownloadPath("archive", option)
			require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "archive", r.p("torrents/old/archive")+strings.TrimPrefix(path, "torrents/old/archive"), userActor))
			require.Equal(t, 1, r.stub.Conflicts("torrents/editCategory"))
			require.Equal(t, option, r.stub.CategoryDownloadPath("archive"))
		})
	}
}

func TestEditCategoryFails(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name      string
		category  string
		fail      func(s *qbtstub.Server)
		sendsEdit bool
	}{
		{name: "qBittorrent rejects the edit", category: "archive", fail: func(s *qbtstub.Server) { s.Reject = http.StatusInternalServerError }, sendsEdit: true},
		{name: "version read fails", category: "archive", fail: func(s *qbtstub.Server) { s.WebAPIVersionStatus = http.StatusBadGateway }},
		{name: "category read fails", category: "archive", fail: func(s *qbtstub.Server) { s.CategoriesStatus = http.StatusInternalServerError }},
		{name: "missing category", category: "missing", fail: func(*qbtstub.Server) {}, sendsEdit: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			option := &qbt.CategoryDownloadPath{Enabled: true, Path: "/data/incomplete/archive"}
			r.stub.AddCategory("archive", r.p("torrents/old/archive"))
			r.stub.SetCategoryDownloadPath("archive", option)
			tc.fail(r.stub)
			require.Error(t, r.sm.EditCategory(t.Context(), r.instanceID, tc.category, r.p("torrents/new"), userActor))
			require.Equal(t, tc.sendsEdit, r.stub.Writes("torrents/editCategory") > 0)
			require.Equal(t, option, r.stub.CategoryDownloadPath("archive"))
		})
	}
}

func TestEditCategoryFollowsTheVersion(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name              string
		cachedVersion     string
		version           string
		sendsSavePathOnly bool
	}{
		{name: "qBittorrent 5.3", cachedVersion: "2.16.1", version: "2.16.1", sendsSavePathOnly: true},
		{name: "downgrade from 5.3", cachedVersion: "2.16.2", version: "2.15.1"},
		{name: "WebAPI 2.16.0", cachedVersion: "2.16.0", version: "2.16.0"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.WebAPIVersion = tc.cachedVersion
			client, err := r.sm.clientPool.GetClientOffline(t.Context(), r.instanceID)
			require.NoError(t, err)
			require.NoError(t, client.RefreshCapabilities(t.Context()))
			r.stub.WebAPIVersion = tc.version
			option := &qbt.CategoryDownloadPath{Enabled: true, Path: "/data/incomplete/archive"}
			r.stub.AddCategory("archive", r.p("torrents/old/archive"))
			r.stub.SetCategoryDownloadPath("archive", option)
			if tc.sendsSavePathOnly {
				r.stub.CategoriesStatus = http.StatusInternalServerError
			}
			require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "archive", r.p("torrents/new"), userActor))
			require.Equal(t, !tc.sendsSavePathOnly, strings.Contains(r.stub.LastBody("torrents/editCategory"), "downloadPathEnabled"))
			require.Equal(t, option, r.stub.CategoryDownloadPath("archive"))
		})
	}
}

func TestFolderCleanupTriggerSlowATMMove(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name    string
		torrent func(r *triggerRig) qbtstub.Torrent
		op      func(r *triggerRig) error
		left    string
		moved   string
	}{
		{
			name: "set category",
			torrent: func(r *triggerRig) qbtstub.Torrent {
				torrent := r.perRelease(hashA, "tv")
				torrent.AutoTMM = true
				return torrent
			},
			op: func(r *triggerRig) error {
				return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "movies", userActor)
			},
			left:  "torrents/tv/Show.S01E01-GRP",
			moved: "torrents/movies/Show.S01E01.mkv",
		},
		{
			name:    "enable ATM",
			torrent: func(r *triggerRig) qbtstub.Torrent { return r.perRelease(hashA, "movies") },
			op: func(r *triggerRig) error {
				return r.sm.SetAutoTMM(r.t.Context(), r.instanceID, []string{hashA}, true, userActor)
			},
			left:  "torrents/tv/Show.S01E01-GRP",
			moved: "torrents/movies/Show.S01E01.mkv",
		},
		{
			name: "edit category",
			torrent: func(r *triggerRig) qbtstub.Torrent {
				r.stub.AddCategory("archive", r.p("torrents/old/archive"))
				return qbtstub.Torrent{Hash: hashA, Name: "A", SavePath: r.p("torrents/old/archive"), Category: "archive", AutoTMM: true,
					Layout: qbtstub.NoRootFolder, Files: []string{"a.mkv"}}
			},
			op: func(r *triggerRig) error {
				return r.sm.EditCategory(r.t.Context(), r.instanceID, "archive", r.p("torrents/new"), userActor)
			},
			left:  "torrents/old",
			moved: "torrents/new/a.mkv",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.add(tc.torrent(r))
			r.stub.SlowMoves = true
			client, err := r.sm.clientPool.GetClientOffline(t.Context(), r.instanceID)
			require.NoError(t, err)
			before := client.SyncOwner().SnapshotUnchecked().Torrents()[0]
			syncs := r.stub.Syncs()

			require.NoError(t, tc.op(r))
			require.Eventually(t, func() bool {
				row := client.SyncOwner().SnapshotUnchecked().Torrents()[0]
				return row.SavePath != before.SavePath && row.ContentPath == before.ContentPath
			}, 5*time.Second, 20*time.Millisecond, "the cache must show the new save path with the old content path")
			require.Eventually(t, func() bool { return r.stub.Syncs() >= syncs+1 }, 5*time.Second, 10*time.Millisecond)

			r.stub.FinishMoves()
			r.requireGone(tc.left)
			require.FileExists(t, r.p(tc.moved))
		})
	}
}

func TestFolderCleanupTriggerDoesNotWaitForCleanup(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"))
	fc := NewFolderCleanup(r.sm.folderCleanup.Load().pool, r.sm, &fakeIgnores{})
	r.sm.SetFolderCleanup(fc)

	require.NoError(t, r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashA}, true, Actor{Kind: ActorUser}))
	require.DirExists(t, r.p("torrents/tv/Show.S01E01-GRP"))
	require.Len(t, fc.pending, 1)

	fc.tick = rigTick
	fc.Start(t.Context())
	t.Cleanup(fc.Stop)
	r.requireGone("torrents/tv/Show.S01E01-GRP")
}

func TestFolderCleanupTriggerPartialSetCategory(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(
		qbtstub.Torrent{Hash: hashA, Name: "A", SavePath: r.p("torrents/tv"), Category: "tv", AutoTMM: true,
			Layout: qbtstub.NoRootFolder, Files: []string{"A/a.mkv"}},
		qbtstub.Torrent{Hash: hashB, Name: "B", SavePath: r.p("torrents/tv"), Category: "tv", AutoTMM: true,
			Layout: qbtstub.NoRootFolder, Files: []string{"B/b.mkv"}},
	)
	r.stub.ConflictAfter = 1

	require.Error(t, r.sm.SetCategory(t.Context(), r.instanceID, []string{hashA, hashB}, "movies", userActor))
	require.FileExists(t, r.p("torrents/movies/A/a.mkv"))
	r.requireKept("torrents/tv/A")
}

func TestFolderCleanupTriggerRejectedRequest(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"))
	r.stub.Reject = 500

	require.Error(t, r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashA}, true, Actor{Kind: ActorUser}))
	require.NoError(t, os.Remove(r.p("torrents/tv/Show.S01E01-GRP/Show.S01E01.mkv")))
	r.requireKept("torrents/tv/Show.S01E01-GRP")
}

func TestFolderCleanupSnapshotsOnlyHashesQBittorrentActsOn(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	torrent := r.perRelease(hashA, "tv")
	torrent.InfohashV1 = hashB
	torrent.InfohashV2 = hashA + strings.Repeat("c", 24)
	r.add(torrent)

	for _, tc := range []struct {
		hashes []string
		want   int
	}{
		{hashes: []string{hashA}, want: 1},
		{hashes: []string{strings.ToUpper(hashA)}, want: 1},
		{hashes: []string{"all"}, want: 1},
		{hashes: []string{"all", hashA}, want: 1},
		{hashes: []string{" " + hashA}, want: 1},
		{hashes: []string{hashA + "\n"}, want: 1},
		{hashes: []string{torrent.InfohashV2}},
		{hashes: []string{hashB}},
		{hashes: []string{"ALL"}},
		{hashes: []string{"zz" + hashA[2:]}},
	} {
		batch := r.sm.PrepareFolderCleanup(t.Context(), r.instanceID, Change{Kind: ChangeDeleteWithFiles}.On(tc.hashes))
		require.Len(t, batch.snaps, tc.want, "%q", tc.hashes)
	}
}

func TestFolderCleanupMarkContentChecksEachTopLevelEntry(t *testing.T) {
	t.Parallel()
	files := []string{"Show.S01E01.nfo", "Sample/sample.mkv", "Show.S01E01.mkv"}
	many := make([]string, folderCleanupContentProbes+1)
	for i := range many {
		many[i] = fmt.Sprintf("e%02d.mkv", i)
	}
	expired, cancel := context.WithCancel(t.Context())
	cancel()
	for _, tc := range []struct {
		name   string
		files  []string
		onDisk []string
		ctx    context.Context
		want   bool
	}{
		{name: "first file there", files: files, onDisk: []string{"Show.S01E01.nfo"}, want: true},
		{name: "first file missing", files: files, onDisk: []string{"Sample/sample.mkv", "Show.S01E01.mkv"}, want: true},
		{name: "first file's folder missing", files: files[1:], onDisk: []string{"Show.S01E01.mkv"}, want: true},
		{name: "all missing", files: files},
		{name: "past the probe limit", files: many, onDisk: many[len(many)-1:]},
		{name: "only a junk name there", files: []string{"Thumbs.db", ".DS_Store", "Show.S01E01.mkv"}, onDisk: []string{"Thumbs.db", ".DS_Store"}},
		{name: "a junk name and real content there", files: []string{"desktop.ini", "Show.S01E01.mkv"}, onDisk: []string{"desktop.ini", "Show.S01E01.mkv"}, want: true},
		{name: "deadline passed", files: files, onDisk: files, ctx: expired},
	} {
		save := filepath.Join(t.TempDir(), "Rel-GRP")
		require.NoError(t, os.MkdirAll(save, 0o755))
		for _, f := range tc.onDisk {
			p := filepath.Join(save, filepath.FromSlash(f))
			require.NoError(t, os.MkdirAll(filepath.Dir(p), 0o755))
			require.NoError(t, os.WriteFile(p, []byte("x"), 0o600))
		}
		ctx := tc.ctx
		if ctx == nil {
			ctx = t.Context()
		}
		snap := folderSnapshot{SavePath: save, ContentPath: save, Layout: layoutNoRootFolder, Files: tc.files}
		snap.markContent(ctx, local.NewBackend())
		require.Equal(t, tc.want, snap.ContentExisted, tc.name)
	}
}

func TestFolderCleanupSetDownloadPathAdmits(t *testing.T) {
	t.Parallel()
	const save, download = "/data/torrents/tv/Rel-GRP", "/data/torrents/incomplete/Rel-GRP"
	for _, tc := range []struct {
		name    string
		torrent qbt.Torrent
		target  string
		want    bool
	}{
		{"from the save path", qbt.Torrent{SavePath: save, ContentPath: save, Progress: 0.5}, "/data/torrents/incomplete/tv", true},
		{"from the save path, root folder", qbt.Torrent{SavePath: save, ContentPath: save + "/Rel"}, "/data/torrents/incomplete/tv", true},
		{"complete, in the save path", qbt.Torrent{SavePath: save, ContentPath: save, Progress: 1}, "/data/torrents/incomplete/tv", false},
		{"complete root folder, in the save path", qbt.Torrent{SavePath: save, ContentPath: save + "/Rel", Progress: 1}, "/data/torrents/incomplete/tv", false},
		{"to the save path itself", qbt.Torrent{SavePath: save, ContentPath: save}, save + "/", false},
		{"empty target without a download path", qbt.Torrent{SavePath: save, ContentPath: save}, "", false},
		{"content outside the save path", qbt.Torrent{SavePath: save, ContentPath: "/data/elsewhere"}, "/data/torrents/incomplete/tv", false},
		{"ATM", qbt.Torrent{SavePath: save, ContentPath: save, AutoManaged: true}, "/data/torrents/incomplete/tv", false},
		{"from the download path", qbt.Torrent{SavePath: save, DownloadPath: download, ContentPath: download}, "/data/torrents/incomplete/tv", true},
		{"back to the save path", qbt.Torrent{SavePath: save, DownloadPath: download, ContentPath: download}, "", true},
		{"same download path", qbt.Torrent{SavePath: save, DownloadPath: download, ContentPath: download}, download, false},
		{"complete, already in the save path", qbt.Torrent{SavePath: save, DownloadPath: download, ContentPath: save}, "/data/torrents/incomplete/tv", false},
	} {
		op := Change{Kind: ChangeSetDownloadPath, Path: tc.target}
		require.Equal(t, tc.want, op.mayMove(fsops.SlashPaths, &tc.torrent), tc.name)
	}
}

func TestFolderCleanupSkipsTorrentsWithoutContentPath(t *testing.T) {
	t.Parallel()
	torrent := qbt.Torrent{SavePath: "/data/torrents/tv", Category: "tv"}
	for kind := ChangeKind(0); kind.String() != ""; kind++ {
		op := Change{Kind: kind, Path: "/data/torrents/movies", Category: "movies", EditedCategory: "tv"}
		require.False(t, op.mayMove(fsops.SlashPaths, &torrent), "kind %d", kind)
	}
}

type hungBackend struct {
	fsops.Backend
	hang    string
	mu      sync.Mutex
	release chan struct{}
	stats   atomic.Int32
	inside  atomic.Int32
	hung    sync.WaitGroup
}

func (b *hungBackend) unhang() {
	b.mu.Lock()
	defer b.mu.Unlock()
	select {
	case <-b.release:
	default:
		close(b.release)
	}
}

func (b *hungBackend) Stat(_ context.Context, p string) (*fsops.LstatInfo, error) {
	b.stats.Add(1)
	if strings.HasPrefix(p, b.hang) {
		b.hung.Add(1)
		defer b.hung.Done()
		b.inside.Add(1)
		defer b.inside.Add(-1)
		b.mu.Lock()
		release := b.release
		b.mu.Unlock()
		<-release
	}
	return b.Backend.Stat(context.Background(), p)
}

type hungRequirer struct {
	backendRequirer
	backend *hungBackend
}

func (h hungRequirer) Require(ctx context.Context, instanceID int, capability models.FilesystemCapability, _ ...models.FilesystemCapability) (fsops.Backend, *models.Instance, error) {
	_, instance, err := h.backendRequirer.Require(ctx, instanceID, capability)
	if err != nil {
		return nil, nil, err
	}
	return h.backend, instance, nil
}

func hungRig(t *testing.T) (*triggerRig, *hungBackend) {
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"), qbtstub.Torrent{Hash: hashB, Name: "Film-GRP", SavePath: r.p("torrents/movies/Film-GRP"),
		Category: "movies", Layout: qbtstub.NoRootFolder, Files: []string{"Film.mkv"}})
	backend := &hungBackend{Backend: local.NewBackend(), hang: r.p("torrents/movies/Film-GRP"), release: make(chan struct{})}
	fc := NewFolderCleanup(hungRequirer{r.sm.folderCleanup.Load().pool, backend}, r.sm, &fakeIgnores{})
	fc.tick = rigTick
	fc.prepareBudget = 200 * time.Millisecond
	fc.proxyPrepareBudget = 200 * time.Millisecond
	fc.Start(t.Context())
	t.Cleanup(fc.Stop)
	t.Cleanup(backend.unhang)
	r.sm.SetFolderCleanup(fc)
	return r, backend
}

func TestFolderCleanupPrepareReturnsPastAHungStat(t *testing.T) {
	t.Parallel()
	for _, proxied := range []bool{false, true} {
		t.Run(fmt.Sprintf("proxied=%v", proxied), func(t *testing.T) {
			t.Parallel()
			r, backend := hungRig(t)
			prepare := func(ctx context.Context, instanceID int, op Change) FolderCleanupBatch {
				return r.sm.prepareFolderCleanup(ctx, instanceID, op, proxied)
			}

			start := time.Now()
			batch := prepare(t.Context(), r.instanceID, Change{Kind: ChangeDeleteWithFiles}.On([]string{hashA, hashB}))
			require.Less(t, time.Since(start), 2*time.Second)
			existed := map[string]bool{}
			for _, snap := range batch.snaps {
				existed[snap.Hash] = snap.ContentExisted
			}
			require.Equal(t, map[string]bool{hashA: true, hashB: false}, existed)
			require.EqualValues(t, 1, backend.inside.Load(), "hashB's Stat is still hung")

			backend.unhang()
			backend.hung.Wait()
			for _, snap := range batch.snaps {
				require.Equal(t, snap.Hash == hashA, snap.ContentExisted, snap.Hash)
			}
		})
	}
}

func TestAProxiedWriteSnapshotsWithinTheProxyBudget(t *testing.T) {
	t.Parallel()
	r, _ := hungRig(t)
	r.sm.folderCleanup.Load().prepareBudget = time.Minute
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()

	start := time.Now()
	sent := false
	err := r.sm.Write(ctx, r.instanceID, Change{Kind: ChangeDeleteWithFiles}.On([]string{hashA, hashB}), Actor{Kind: ActorClientProxy},
		func(context.Context) (Sent, error) { sent = true; return Sent{}, nil })
	require.NoError(t, err)
	require.True(t, sent, "a write that passes the change gate is sent")
	require.Less(t, time.Since(start), 2*time.Second, "a proxied write waits for the proxy budget, not for the budget of qui's own writes")
}

func TestFolderCleanupBulkDeletePastAHungStat(t *testing.T) {
	t.Parallel()
	r, _ := hungRig(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()

	require.NoError(t, r.sm.DeleteTorrents(ctx, r.instanceID, []string{hashA, hashB}, true, Actor{Kind: ActorUser}))
	require.Equal(t, 1, r.stub.Writes("torrents/delete"))
	r.requireGone("torrents/tv/Show.S01E01-GRP")
	r.requireKept("torrents/movies/Film-GRP")
	require.NoFileExists(t, r.p("torrents/movies/Film-GRP/Film.mkv"))
}

func TestFolderCleanupSnapshotStartsNoStatPastTheDeadline(t *testing.T) {
	t.Parallel()
	r, backend := hungRig(t)
	stats := backend.stats.Load()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	torrents := []*qbt.Torrent{
		{Hash: hashA, SavePath: r.p("torrents/tv"), ContentPath: r.p("torrents/tv/Rel-A")},
		{Hash: hashB, SavePath: r.p("torrents/tv"), ContentPath: r.p("torrents/tv/Rel-B")},
	}

	for range 50 {
		snaps := r.sm.snapshotFolders(ctx, r.instanceID, backend, torrents, false)
		require.Len(t, snaps, 2)
	}
	require.Equal(t, stats, backend.stats.Load())
}

type remoteRowStore struct{}

func (remoteRowStore) Get(_ context.Context, id int) (*models.Instance, error) {
	return &models.Instance{ID: id, SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key", SSHHostKeyEncrypted: "enc-hostkey"}, nil
}

type batchSpy struct {
	fsops.Backend
	batches atomic.Int32
	stats   atomic.Int32
}

func (s *batchSpy) Stat(ctx context.Context, p string) (*fsops.LstatInfo, error) {
	s.stats.Add(1)
	return s.Backend.Stat(ctx, p)
}

func (s *batchSpy) StatBatch(ctx context.Context, paths []string) ([]*fsops.LstatInfo, []error) {
	s.batches.Add(1)
	return fsops.StatAll(ctx, s.Backend, paths)
}

func (s *batchSpy) LstatBatch(ctx context.Context, paths []string) ([]*fsops.LstatInfo, []error) {
	s.batches.Add(1)
	return fsops.LstatAll(ctx, s.Backend, paths)
}

func TestFolderCleanupPrepareTakesOneBatchStatOnARemoteInstance(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"),
		qbtstub.Torrent{Hash: hashB, Name: "Film-GRP", SavePath: r.p("torrents/movies"), Category: "movies",
			Layout: qbtstub.RootFolder, Files: []string{"Film.mkv"}},
		qbtstub.Torrent{Hash: hashC, Name: "Clip.mkv", SavePath: r.p("torrents/movies"), Category: "movies",
			Layout: qbtstub.SingleFile})
	require.NoError(t, os.Remove(r.p("torrents/movies/Clip.mkv")))
	spy := &batchSpy{Backend: local.NewBackend()}
	pool := fsops.NewPoolWithRemote(remoteRowStore{}, local.NewBackend(), func(*models.Instance) fsops.Backend { return spy })
	r.sm.SetFolderCleanup(NewFolderCleanup(pool, r.sm, &fakeIgnores{}))

	batch := r.sm.PrepareFolderCleanup(t.Context(), r.instanceID,
		Change{Kind: ChangeDeleteWithFiles}.On([]string{hashA, hashB, hashC}))

	require.EqualValues(t, 1, spy.batches.Load())
	require.Zero(t, spy.stats.Load())
	existed := map[string]bool{}
	for _, snap := range batch.snaps {
		existed[snap.Hash] = snap.ContentExisted
	}
	require.Equal(t, map[string]bool{hashA: true, hashB: true, hashC: false}, existed)
}

func TestBulkDeleteNotifiesFilesChanged(t *testing.T) {
	t.Parallel()
	for _, deleteFiles := range []bool{false, true} {
		t.Run(fmt.Sprintf("deleteFiles=%t", deleteFiles), func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.add(r.perRelease(hashA, "tv"))
			var mu sync.Mutex
			var got []string
			r.sm.SetFilesChangedHandler(func(_ int, hash string) {
				mu.Lock()
				defer mu.Unlock()
				got = append(got, hash)
			})

			require.NoError(t, r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashA}, deleteFiles, Actor{Kind: ActorUser}))

			mu.Lock()
			defer mu.Unlock()
			require.Equal(t, []string{hashA}, got, "a delete through qui drops the remembered cross-seed read")
		})
	}
}

func TestBulkDeleteWarnsOnlyWhenTheFilesCacheDropFails(t *testing.T) {
	for _, tc := range []struct {
		name  string
		files FilesManager
		warns int
	}{
		{"drop fails", &failingRenameCache{stubFilesManager: &stubFilesManager{}}, 1},
		{"drop works", &stubFilesManager{}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newTriggerRig(t)
			r.add(r.perRelease(hashA, "tv"))
			r.sm.SetFilesManager(tc.files)

			lines := logbudget.Count(t, func() {
				require.NoError(t, r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashA}, false, userActor))
			})
			require.Equal(t, tc.warns, lines[logbudget.Line{Level: "warn", Message: "Failed to drop the cached file list of a torrent after a write"}])
		})
	}
}

func (r *triggerRig) syncPending() bool {
	r.sm.syncDebounceMu.Lock()
	defer r.sm.syncDebounceMu.Unlock()
	_, ok := r.sm.debouncedSyncTimers[r.instanceID]
	return ok
}

func TestRemoveCategoriesStartsASync(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"))

	require.NoError(t, r.sm.RemoveCategories(t.Context(), r.instanceID, []string{"movies"}, userActor))
	require.True(t, r.syncPending(), "an accepted removal starts a sync")
	require.Eventually(t, func() bool { return !r.syncPending() }, 5*time.Second, 10*time.Millisecond)
}

func TestEditPath(t *testing.T) {
	t.Parallel()

	t.Run("hashes not in qBittorrent", func(t *testing.T) {
		t.Parallel()
		r := newTriggerRig(t)
		r.add()

		require.ErrorContains(t, r.sm.SetTags(t.Context(), r.instanceID, []string{hashA}, "keep"), "no valid torrents found to set tags")
		require.Zero(t, r.stub.Writes("torrents/setTags"))
	})

	t.Run("qBittorrent rejects the edit", func(t *testing.T) {
		t.Parallel()
		r := newTriggerRig(t)
		r.add(r.perRelease(hashA, "tv"))
		fc := NewFolderCleanup(r.sm.folderCleanup.Load().pool, r.sm, &fakeIgnores{})
		r.sm.SetFolderCleanup(fc)
		r.stub.Reject = http.StatusInternalServerError

		require.Error(t, r.sm.SetLocation(t.Context(), r.instanceID, []string{hashA}, r.p("torrents/movies"), userActor))
		require.Equal(t, 1, r.stub.Writes("torrents/setLocation"))
		require.Empty(t, fc.pending, "a rejected edit queues no folder cleanup")
		require.False(t, r.syncPending(), "a rejected edit starts no sync")
	})

	t.Run("qBittorrent accepts the edit", func(t *testing.T) {
		t.Parallel()
		r := newTriggerRig(t)
		r.add(r.perRelease(hashA, "tv"))
		syncs := r.stub.Syncs()

		require.NoError(t, r.sm.SetTags(t.Context(), r.instanceID, []string{hashA}, "keep"))
		require.Equal(t, []string{"keep"}, r.stub.Tags(hashA))
		require.True(t, r.syncPending(), "an accepted edit starts a sync")
		require.Eventually(t, func() bool { return !r.syncPending() }, 5*time.Second, 10*time.Millisecond)
		require.Equal(t, syncs+1, r.stub.Syncs(), "an accepted edit starts one sync")
	})
}

func TestBulkActionRefusesDelete(t *testing.T) {
	t.Parallel()
	for _, action := range []string{"delete", "deleteWithFiles"} {
		t.Run(action, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.add(r.perRelease(hashA, "tv"))

			require.Error(t, r.sm.BulkAction(t.Context(), r.instanceID, []string{hashA}, action))
			require.Zero(t, r.stub.Calls("torrents/delete"))
		})
	}
}
