// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func newWritePathRig(t *testing.T, fm FilesManager, hashes ...string) (*SyncManager, *qbtstub.Server) {
	t.Helper()
	root := t.TempDir()
	stub := qbtstub.New(t, root)
	for _, hash := range hashes {
		stub.Add(qbtstub.Torrent{Hash: hash, Name: "Show.S01E01-GRP", SavePath: filepath.Join(root, hash),
			Layout: qbtstub.NoRootFolder, Files: []string{"Show.S01E01.mkv"}})
	}
	client, err := NewClientWithTimeout(1, stub.URL, "", "", "", nil, nil, false, time.Second, time.Second)
	require.NoError(t, err)
	t.Cleanup(client.optimisticUpdates.Close)
	require.NoError(t, client.SyncOwner().Sync(t.Context()))
	sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)
	sm.SetFilesManager(fm)
	return sm, stub
}

func TestAWriteThatFailedDropsTheCachedFileListOfItsKind(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		write func(ctx context.Context, sm *SyncManager) error
		fail  func(stub *qbtstub.Server, cancel context.CancelFunc)
		reads int
	}{
		"qBittorrent refuses a file priority write": {
			write: func(ctx context.Context, sm *SyncManager) error {
				return sm.SetTorrentFilePriority(ctx, 1, hashA, []int{0}, 0, userActor)
			},
			fail:  func(stub *qbtstub.Server, _ context.CancelFunc) { stub.Reject = http.StatusConflict },
			reads: 1,
		},
		"the answer to a file priority write does not arrive": {
			write: func(ctx context.Context, sm *SyncManager) error {
				return sm.SetTorrentFilePriority(ctx, 1, hashA, []int{0}, 0, userActor)
			},
			fail: func(stub *qbtstub.Server, cancel context.CancelFunc) {
				stub.SetOnWrite(func(endpoint string) {
					if endpoint == "torrents/filePrio" {
						cancel()
					}
				})
			},
			reads: 1,
		},
		"qBittorrent refuses a write with no Files cache step": {
			write: func(ctx context.Context, sm *SyncManager) error {
				return sm.SetCategory(ctx, 1, []string{hashA}, "movies", userActor)
			},
			fail:  func(stub *qbtstub.Server, _ context.CancelFunc) { stub.Reject = http.StatusConflict },
			reads: 0,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			cached := qbt.TorrentFiles{{Name: "Show.S01E01.mkv", Size: 1, Priority: 1}}
			fm := &stubFilesManager{cached: map[string]qbt.TorrentFiles{hashA: cached}}
			sm, stub := newWritePathRig(t, fm, hashA)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			tc.fail(stub, cancel)

			require.Error(t, tc.write(ctx, sm))

			stub.Reject = 0
			_, err := sm.GetTorrentFilesBatch(t.Context(), 1, []string{hashA}, FileListRead{})
			require.NoError(t, err)
			require.Equal(t, tc.reads, stub.FileListReads(hashA))
		})
	}
}

func TestAFailedFilesCacheDropLogsDoNotGrowWithTheTorrents(t *testing.T) {
	deletes := func(count int) logbudget.Lines {
		hashes := make([]string, count)
		for i := range hashes {
			hashes[i] = fmt.Sprintf("%040x", 0xb000+i)
		}
		fm := &failingRenameCache{stubFilesManager: &stubFilesManager{cached: map[string]qbt.TorrentFiles{}}}
		sm, stub := newWritePathRig(t, fm, hashes...)
		lines := logbudget.Count(t, func() {
			require.NoError(t, sm.DeleteTorrents(t.Context(), 1, hashes, false, userActor))
		})
		require.Equal(t, 1, stub.Writes("torrents/delete"))
		require.Equal(t, count, lines.Message("Failed to drop the cached file list of a torrent after a write"),
			"each torrent reaches the line")
		require.Equal(t, 1, lines.Message("Failed to drop the cached file lists of a write"))
		return lines
	}
	logbudget.AssertFlat(t, deletes(20), deletes(200))
}
