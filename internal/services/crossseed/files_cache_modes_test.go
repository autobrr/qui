// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"net/http"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/filesmanager"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

const (
	cacheModeHashA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	cacheModeHashB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

type filesCacheRig struct {
	stub       *qbtstub.Server
	clients    *qbittorrent.ClientPool
	sm         *qbittorrent.SyncManager
	db         *database.DB
	instanceID int
}

func newFilesCacheRig(t *testing.T, torrents ...qbtstub.Torrent) *filesCacheRig {
	t.Helper()
	ctx := t.Context()
	savePath := t.TempDir()
	stub := qbtstub.New(t, savePath)
	for _, torrent := range torrents {
		torrent.SavePath = savePath
		stub.Add(torrent)
	}

	db := testdb.NewMigratedSQLite(t, "crossseed-files-cache-modes")
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(ctx, "lib", stub.URL, "user", "pass", nil, nil, false, new(true))
	require.NoError(t, err)

	clients, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), 60*time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clients.Close() })
	_, err = clients.GetClient(ctx, instance.ID)
	require.NoError(t, err)

	sm := qbittorrent.NewSyncManager(clients, nil)
	sm.SetFilesManager(filesmanager.NewService(db))
	return &filesCacheRig{stub: stub, clients: clients, sm: sm, db: db, instanceID: instance.ID}
}

func (r *filesCacheRig) rename(t *testing.T, torrent qbtstub.Torrent, name string) {
	t.Helper()
	r.stub.DeleteElsewhere(torrent.Hash)
	torrent.SavePath = r.stub.DefaultSavePath()
	torrent.Name = name
	r.stub.Add(torrent)
	client, err := r.clients.GetClient(t.Context(), r.instanceID)
	require.NoError(t, err)
	require.NoError(t, client.SyncOwner().Sync(t.Context()))
}

func (r *filesCacheRig) age(t *testing.T, hash string, d time.Duration, withoutPrint bool) {
	t.Helper()
	at := time.Now().UTC().Add(-d)
	query := `UPDATE torrent_files_sync SET last_synced_at = ?, print_synced_at = ? WHERE torrent_hash_id = (SELECT id FROM string_pool WHERE value = ?)`
	if withoutPrint {
		query = `UPDATE torrent_files_sync SET last_synced_at = ?, print_synced_at = ?, maindata_print = NULL WHERE torrent_hash_id = (SELECT id FROM string_pool WHERE value = ?)`
	}
	_, err := r.db.ExecContext(t.Context(), query, at, at, hash)
	require.NoError(t, err)
}

func (r *filesCacheRig) fileRequests(t *testing.T, read qbittorrent.FileListRead, hashes ...string) int {
	t.Helper()
	before := r.stub.Calls("torrents/files")
	files, err := r.sm.GetTorrentFilesBatch(t.Context(), r.instanceID, hashes, read)
	require.NoError(t, err)
	require.Len(t, files, len(hashes))
	return r.stub.Calls("torrents/files") - before
}

func TestCachedTorrentFilesRefreshAfterFiveIdleMinutes(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		client := newFakeSyncManager(&models.Instance{ID: 1}, nil, map[string]qbt.TorrentFiles{
			cacheModeHashA: {{Name: "original.mkv"}},
		})
		svc := testService(t, Parts{Sync: client})
		read := func() string {
			t.Helper()
			files, err := svc.getTorrentFilesCached(t.Context(), svc.syncManager, 1, cacheModeHashA)
			require.NoError(t, err)
			require.Len(t, files, 1)
			return files[0].Name
		}

		require.Equal(t, "original.mkv", read())
		client.files[cacheModeHashA][0].Name = "renamed.mkv"
		time.Sleep(4 * time.Minute)
		require.Equal(t, "original.mkv", read())
		time.Sleep(5 * time.Minute)
		require.Equal(t, "renamed.mkv", read())
	})
}

func TestCopyGroupsFileReadFetchesOnlyAMovedPrint(t *testing.T) {
	t.Parallel()

	moved := qbtstub.Torrent{Hash: cacheModeHashA, Name: "Show.S01", Layout: qbtstub.RootFolder, Files: []string{"e01.mkv"}}
	kept := qbtstub.Torrent{Hash: cacheModeHashB, Name: "Film.2020", Layout: qbtstub.SingleFile}
	rig := newFilesCacheRig(t, moved, kept)

	require.Equal(t, 2, rig.fileRequests(t, copyGroupsFileRead, cacheModeHashA, cacheModeHashB))

	rig.rename(t, moved, "Show.S01.REPACK")
	rig.age(t, cacheModeHashB, 100*time.Hour, false)

	require.Equal(t, 1, rig.fileRequests(t, copyGroupsFileRead, cacheModeHashA, cacheModeHashB), "only the moved print is fetched")
}

func TestCopyGroupsFileReadFetchesAListWithNoPrintOnce(t *testing.T) {
	t.Parallel()

	kept := qbtstub.Torrent{Hash: cacheModeHashA, Name: "Film.2020", Layout: qbtstub.SingleFile}
	rig := newFilesCacheRig(t, kept)
	require.Equal(t, 1, rig.fileRequests(t, copyGroupsFileRead, cacheModeHashA))

	rig.age(t, cacheModeHashA, 100*time.Hour, true)

	require.Equal(t, 1, rig.fileRequests(t, copyGroupsFileRead, cacheModeHashA), "a list with no print cannot show a change")
	require.Zero(t, rig.fileRequests(t, copyGroupsFileRead, cacheModeHashA), "the fetch stored a print")
}

func (r *filesCacheRig) localTitle(t *testing.T, svc *Service, folder qbtstub.Torrent) string {
	t.Helper()
	torrent := &qbt.Torrent{Hash: folder.Hash, Name: folder.Name}
	pending := svc.requestLocalReads(t.Context(), r.instanceID, slices.Values([]*qbt.Torrent{torrent}))
	for done := range pending.fills {
		<-done
	}
	return pending.wait(t.Context()).read(svc.matcher(), r.instanceID, torrent).release.Title
}

func TestLocalReadDuringRenameDoesNotRememberTheOldTitle(t *testing.T) {
	t.Parallel()
	const oldName = "Season 2/Northern.Sky.S02E01.1080p.WEB.H264-GRP.mkv"
	const newName = "Season 2/Southern.Sky.S02E01.1080p.WEB.H264-GRP.mkv"
	folder := qbtstub.Torrent{Hash: cacheModeHashA, Name: "Season 2", Layout: qbtstub.NoRootFolder, Files: []string{oldName}}
	rig := newFilesCacheRig(t, folder)
	rig.stub.StaleFileLists = 1
	svc := rig.localReadService(t)

	require.Equal(t, "Northern Sky", rig.localTitle(t, svc, folder))
	require.NoError(t, rig.sm.RenameTorrentFile(t.Context(), rig.instanceID, folder.Hash, oldName, newName, qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
	require.Empty(t, rig.localTitle(t, svc, folder), "an old file list cannot fill the memo during a rename")
	require.Equal(t, "Southern Sky", rig.localTitle(t, svc, folder))
	require.Equal(t, "Southern Sky", rig.localTitle(t, svc, folder))
	require.Equal(t, 3, rig.stub.FileListReads(folder.Hash))
}

func TestLocalReadAfterUndoingFileAndFolderRenames(t *testing.T) {
	t.Parallel()
	const original = "Northern.Sky.S02E01.1080p.WEB.H264-GRP.mkv"
	folder := qbtstub.Torrent{Hash: cacheModeHashA, Name: "Season 2", Layout: qbtstub.NoRootFolder, Files: []string{"A/" + original}}
	rig := newFilesCacheRig(t, folder)
	svc := rig.localReadService(t)
	actor := qbittorrent.Actor{Kind: qbittorrent.ActorUser}
	require.NoError(t, rig.sm.RenameTorrentFile(t.Context(), rig.instanceID, folder.Hash, "A/"+original, "A/new.mkv", actor))
	require.NoError(t, rig.sm.RenameTorrentFolder(t.Context(), rig.instanceID, folder.Hash, "A", "B", actor))
	require.NoError(t, rig.sm.RenameTorrentFile(t.Context(), rig.instanceID, folder.Hash, "B/new.mkv", "B/"+original, actor))
	require.NoError(t, rig.sm.RenameTorrentFolder(t.Context(), rig.instanceID, folder.Hash, "B", "A", actor))

	require.Equal(t, "Northern Sky", rig.localTitle(t, svc, folder))
	require.Zero(t, rig.fileRequests(t, copyGroupsFileRead, folder.Hash))
}

func TestLocalReadAfterMovingAFileBackToItsOriginalFolder(t *testing.T) {
	t.Parallel()
	const file = "sub/Northern.Sky.S02E01.1080p.WEB.H264-GRP.mkv"
	folder := qbtstub.Torrent{Hash: cacheModeHashA, Name: "Season 2", Layout: qbtstub.NoRootFolder, Files: []string{"A/" + file, "A/sub/info.nfo"}}
	rig := newFilesCacheRig(t, folder)
	rig.stub.StaleFileLists = 1
	svc := rig.localReadService(t)
	actor := qbittorrent.Actor{Kind: qbittorrent.ActorUser}
	require.NoError(t, rig.sm.RenameTorrentFolder(t.Context(), rig.instanceID, folder.Hash, "A", "B", actor))
	require.NoError(t, rig.sm.RenameTorrentFile(t.Context(), rig.instanceID, folder.Hash, "B/"+file, "A/"+file, actor))

	require.Empty(t, rig.localTitle(t, svc, folder), "the sibling has not moved yet")
	require.Equal(t, "Northern Sky", rig.localTitle(t, svc, folder))
	require.Zero(t, rig.fileRequests(t, copyGroupsFileRead, folder.Hash))
}

func TestLateFileListPreservesConfirmedLocalTitle(t *testing.T) {
	t.Parallel()
	const oldName = "Season 2/Northern.Sky.S02E01.1080p.WEB.H264-GRP.mkv"
	const newName = "Season 2/Southern.Sky.S02E01.1080p.WEB.H264-GRP.mkv"
	folder := qbtstub.Torrent{Hash: cacheModeHashA, Name: "Season 2", Layout: qbtstub.NoRootFolder, Files: []string{oldName}}
	rig := newFilesCacheRig(t, folder)
	rig.stub.StaleFileLists = 1
	svc := rig.localReadService(t)
	require.NoError(t, rig.sm.RenameTorrentFile(t.Context(), rig.instanceID, folder.Hash, oldName, newName, qbittorrent.Actor{Kind: qbittorrent.ActorUser}))

	client, err := rig.clients.GetClient(t.Context(), rig.instanceID)
	require.NoError(t, err)
	started, release := make(chan struct{}), make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	defer unblock()
	var paused atomic.Bool
	transport := client.HTTPClient().Transport
	client.HTTPClient().Transport = testutil.RoundTripFunc(func(r *http.Request) (*http.Response, error) {
		response, err := transport.RoundTrip(r)
		if r.URL.Path == "/api/v2/torrents/files" && !paused.Swap(true) {
			close(started)
			<-release
		}
		return response, err
	})
	torrent := &qbt.Torrent{Hash: folder.Hash, Name: folder.Name, ContentPath: rig.stub.DefaultSavePath()}
	done := make(chan error, 1)
	go func() {
		views := []qbittorrent.CrossInstanceTorrentView{{TorrentView: &qbittorrent.TorrentView{Torrent: torrent}}}
		_, _, err := svc.copyGroups.readFiles(t.Context(), rig.instanceID, views)
		done <- err
	}()
	select {
	case <-started:
	case err := <-done:
		t.Fatalf("copy groups finished before reading the old files: %v", err)
	}
	require.Equal(t, "Southern Sky", rig.localTitle(t, svc, folder))
	pending := svc.requestLocalReads(t.Context(), rig.instanceID, slices.Values([]*qbt.Torrent{torrent}))
	mark := svc.copyGroups.marks
	unblock()
	require.NoError(t, <-done)
	require.Greater(t, svc.copyGroups.marks, mark, "copy groups must retry the old read")
	require.Equal(t, "Southern Sky", pending.wait(t.Context()).read(svc.matcher(), rig.instanceID, torrent).release.Title)
}

func TestLocalReadAfterConsecutiveNestedFolderMoves(t *testing.T) {
	t.Parallel()
	folder := qbtstub.Torrent{Hash: cacheModeHashA, Name: "Season 2", Layout: qbtstub.NoRootFolder}
	rig := newFilesCacheRig(t, folder)
	rig.stub.Edit(folder.Hash, func(torrent *qbtstub.Torrent) {
		torrent.Files = []string{"A/Northern.Sky.S02E01.1080p.WEB.H264-GRP.mkv"}
	})
	svc := rig.localReadService(t)
	actor := qbittorrent.Actor{Kind: qbittorrent.ActorUser}
	require.NoError(t, rig.sm.RenameTorrentFolder(t.Context(), rig.instanceID, folder.Hash, "A", "A/archive", actor))
	require.NoError(t, rig.sm.RenameTorrentFolder(t.Context(), rig.instanceID, folder.Hash, "A/archive", "A/other", actor))

	require.Equal(t, "Northern Sky", rig.localTitle(t, svc, folder))
	require.Zero(t, rig.fileRequests(t, copyGroupsFileRead, folder.Hash))
}

func TestLocalReadsKeepTheirFilesAge(t *testing.T) {
	t.Parallel()

	folder := qbtstub.Torrent{Hash: cacheModeHashA, Name: "Season 2", Layout: qbtstub.RootFolder, Files: []string{"e01.mkv"}}
	rig := newFilesCacheRig(t, folder)
	require.Equal(t, 1, rig.fileRequests(t, qbittorrent.FileListRead{}, cacheModeHashA))

	rig.rename(t, folder, "Season 02")
	rig.age(t, cacheModeHashA, 20*time.Hour, false)

	svc := rig.localReadService(t)
	before := rig.stub.Calls("torrents/files")
	svc.fillLocalReads(t.Context(), rig.instanceID, []localTorrent{{hash: cacheModeHashA, name: "Season 2"}}, make(chan struct{}), true)
	require.Equal(t, before, rig.stub.Calls("torrents/files"), "the first fill reads the 20 h old list")
}

func TestLocalReadRefreshKeepsAListWithAMatchingPrintUnderADay(t *testing.T) {
	t.Parallel()

	folder := qbtstub.Torrent{Hash: cacheModeHashA, Name: "Season 2", Layout: qbtstub.RootFolder, Files: []string{"e01.mkv"}}
	rig := newFilesCacheRig(t, folder)
	require.Equal(t, 1, rig.fileRequests(t, qbittorrent.FileListRead{}, cacheModeHashA))
	svc := rig.localReadService(t)
	refresh := func() int {
		before := rig.stub.Calls("torrents/files")
		svc.fillLocalReads(t.Context(), rig.instanceID, []localTorrent{{hash: cacheModeHashA, name: "Season 2"}}, make(chan struct{}), false)
		return rig.stub.Calls("torrents/files") - before
	}

	rig.age(t, cacheModeHashA, 2*time.Hour, false)
	require.Zero(t, refresh(), "a 2 h old list with a matching print is kept")

	rig.age(t, cacheModeHashA, 24*time.Hour, false)
	require.Equal(t, 1, refresh(), "a list past its backstop is fetched")
}

func (r *filesCacheRig) localReadService(tb testing.TB) *Service {
	svc := testService(tb, Parts{Sync: r.sm, Settings: fixedSettings{settings: &models.CrossSeedAutomationSettings{}}})
	return svc
}
