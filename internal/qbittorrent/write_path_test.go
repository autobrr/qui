// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/Masterminds/semver/v3"
	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

type writePathRig struct {
	sm      *SyncManager
	stub    *qbtstub.Server
	notices atomic.Int32
}

func newWritePathRig(t *testing.T, fm FilesManager, front func(stub http.Handler) http.Handler, hashes ...string) *writePathRig {
	t.Helper()
	root := t.TempDir()
	r := &writePathRig{stub: qbtstub.New(t, root)}
	for _, hash := range hashes {
		r.stub.Add(qbtstub.Torrent{Hash: hash, Name: "Show.S01E01-GRP", SavePath: filepath.Join(root, hash),
			Layout: qbtstub.NoRootFolder, Files: []string{"Show.S01E01.mkv"}})
	}
	url := r.stub.URL
	if front != nil {
		srv := httptest.NewServer(front(r.stub.Config.Handler))
		t.Cleanup(srv.Close)
		url = srv.URL
	}
	api := qbt.NewClient(qbt.Config{Host: url})
	client := &Client{
		api:               api,
		instanceID:        1,
		syncManager:       syncowner.New(api, qbt.DefaultSyncOptions()),
		optimisticUpdates: ttlcache.New[string, *OptimisticTorrentUpdate](),
	}
	t.Cleanup(client.optimisticUpdates.Close)
	client.updateHealthStatus(true)
	client.setVersion(semver.MustParse("2.11.4"))
	require.NoError(t, client.SyncOwner().Sync(t.Context()))
	r.sm = NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)
	t.Cleanup(r.sm.StopSyncsAfterWrites)
	r.sm.SetFilesManager(fm)
	r.sm.SetFilesChangedHandler(func(int, string) { r.notices.Add(1) })
	return r
}

func TestAWriteThatFailedDropsTheCachedFileListOfItsKind(t *testing.T) {
	t.Parallel()
	setPriority := func(ctx context.Context, sm *SyncManager) error {
		return sm.SetTorrentFilePriority(ctx, 1, hashA, []int{0}, 0, userActor)
	}
	refuse := func(stub *qbtstub.Server) { stub.Reject = http.StatusConflict }
	for name, tc := range map[string]struct {
		write   func(ctx context.Context, sm *SyncManager) error
		refuse  func(stub *qbtstub.Server)
		hang    string
		reads   int
		notices int32
	}{
		"qBittorrent refuses a file priority write":           {write: setPriority, refuse: refuse, reads: 1},
		"the answer to a file priority write does not arrive": {write: setPriority, hang: "/api/v2/torrents/filePrio", reads: 1},
		"qBittorrent refuses a file rename": {
			write: func(ctx context.Context, sm *SyncManager) error {
				return sm.RenameTorrentFile(ctx, 1, hashA, "Show.S01E01.mkv", "Show.S01E01.720p.mkv", userActor)
			},
			refuse: refuse, reads: 1, notices: 1,
		},
		"qBittorrent refuses a write with no Files cache step": {
			write: func(ctx context.Context, sm *SyncManager) error {
				return sm.SetCategory(ctx, 1, []string{hashA}, "movies", userActor)
			},
			refuse: refuse, reads: 0,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			var front func(http.Handler) http.Handler
			if tc.hang != "" {
				front = func(stub http.Handler) http.Handler {
					return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
						if r.URL.Path == tc.hang {
							_ = r.ParseForm()
							cancel()
							<-r.Context().Done()
							return
						}
						stub.ServeHTTP(w, r)
					})
				}
			}
			cached := qbt.TorrentFiles{{Name: "Show.S01E01.mkv", Size: 1, Priority: 1}}
			rig := newWritePathRig(t, &stubFilesManager{cached: map[string]qbt.TorrentFiles{hashA: cached}}, front, hashA)
			if tc.refuse != nil {
				tc.refuse(rig.stub)
			}

			require.Error(t, tc.write(ctx, rig.sm))

			rig.stub.Reject = 0
			for range 2 {
				_, err := rig.sm.GetTorrentFilesBatch(t.Context(), 1, []string{hashA}, FileListRead{})
				require.NoError(t, err)
			}
			require.Equal(t, tc.reads, rig.stub.FileListReads(hashA), "the first read after the write asks qBittorrent, the second reads the cache")
			require.Equal(t, tc.notices, rig.notices.Load())
		})
	}
}

func TestAFailedFilesCacheDropLogsDoNotGrowWithTheTorrents(t *testing.T) {
	const perTorrent = "Failed to drop the cached file list of a torrent after a write"
	deletes := func(count int) logbudget.Lines {
		hashes := make([]string, count)
		for i := range hashes {
			hashes[i] = fmt.Sprintf("%040x", 0xb000+i)
		}
		fm := &failingRenameCache{stubFilesManager: &stubFilesManager{cached: map[string]qbt.TorrentFiles{}}}
		rig := newWritePathRig(t, fm, nil, hashes...)
		lines := logbudget.Count(t, func() {
			require.NoError(t, rig.sm.DeleteTorrents(t.Context(), 1, hashes, false, userActor))
			rig.sm.StopSyncsAfterWrites()
		})
		require.Equal(t, 1, rig.stub.Writes("torrents/delete"))
		require.Equal(t, count, lines.Message(perTorrent), "each torrent reaches the line")
		require.Equal(t, filesDropWarnings, lines[logbudget.Line{Level: "warn", Message: perTorrent}])
		require.Equal(t, 1, lines.Message("Failed to drop the cached file lists of a write"))
		return lines
	}
	logbudget.AssertFlat(t, deletes(20), deletes(200))
}

func TestAPreferenceSaveDropsTheCachedPreferences(t *testing.T) {
	t.Parallel()
	rig := newWritePathRig(t, &stubFilesManager{}, nil)
	client, err := rig.sm.clientPool.GetClient(t.Context(), 1)
	require.NoError(t, err)
	_, err = client.GetAppPreferences(t.Context())
	require.NoError(t, err)
	_, err = client.GetAppPreferences(t.Context())
	require.NoError(t, err)
	require.Equal(t, 1, rig.stub.Calls("app/preferences"), "the second read comes from the cache")

	require.NoError(t, rig.sm.Write(t.Context(), 1, Change{Kind: ChangeSetPreferences}, userActor,
		func(context.Context) (Sent, error) { return Sent{Accepted: true}, nil }))
	_, err = client.GetAppPreferences(t.Context())
	require.NoError(t, err)
	require.Equal(t, 2, rig.stub.Calls("app/preferences"))
}

func TestARenameOfAHybridTorrentExpectsTheNewPathOnlyUnderTheHashThatQuiReads(t *testing.T) {
	const hybridV2 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab"
	cached := qbt.TorrentFiles{{Name: "Show.S01E01.mkv", Size: 1, Priority: 1}}
	fm := &stubFilesManager{cached: map[string]qbt.TorrentFiles{hashA: cached, hybridV2: cached}}
	rig := newWritePathRig(t, fm, nil)
	rig.stub.Add(qbtstub.Torrent{Hash: hashA, InfohashV1: hashA, InfohashV2: hybridV2, Name: "Show.S01E01-GRP",
		SavePath: filepath.Join(t.TempDir(), hashA), Layout: qbtstub.NoRootFolder, Files: []string{"Show.S01E01.mkv"}})
	client, err := rig.sm.clientPool.GetClient(t.Context(), 1)
	require.NoError(t, err)
	require.NoError(t, client.SyncOwner().Sync(t.Context()))

	require.NoError(t, rig.sm.RenameTorrentFile(t.Context(), 1, hashA, "Show.S01E01.mkv", "Show.S01E01.Renamed.mkv", userActor))

	require.NotContains(t, fm.cached, hashA)
	require.NotContains(t, fm.cached, hybridV2, "the list cached under the other hash goes too")
	f := &rig.sm.filesInvalidations
	f.mu.RLock()
	defer f.mu.RUnlock()
	require.Contains(t, f.renames, filesInvalidationKey{1, hashA})
	require.NotContains(t, f.renames, filesInvalidationKey{1, hybridV2}, "no read under the other hash ever confirms the rename")
}
