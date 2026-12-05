// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
)

type restoreHolds struct{ held infohash.Hash }

func (h restoreHolds) HoldsAny(int) bool { return true }

func (h restoreHolds) Hold(_ int, hash infohash.Hash, _ qbittorrent.Actor) error {
	if hash == h.held {
		return errTransferHolds
	}
	return nil
}

var errTransferHolds = errors.New("a Transfer holds this torrent")

func TestARestoreShowsAHeldTorrentAsAnErrorOfItsStepAndDeletesTheRest(t *testing.T) {
	t.Parallel()
	const (
		held = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		free = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	)
	root := t.TempDir()
	stub := qbtstub.New(t, root)
	stub.Add(qbtstub.Torrent{Hash: held, Name: "Example.Show.S01E01-GRP", SavePath: root, Files: []string{"a.mkv"}})
	stub.Add(qbtstub.Torrent{Hash: free, Name: "Example.Show.S01E02-GRP", SavePath: root, Files: []string{"b.mkv"}})

	db := testdb.NewMigratedSQLite(t, "backups-restore-held")
	instances, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "test", stub.URL, "", "", nil, nil, false, nil)
	require.NoError(t, err)
	pool, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), time.Minute)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	heldHash, err := infohash.Parse(held)
	require.NoError(t, err)
	syncManager := qbittorrent.NewSyncManager(pool, nil)
	syncManager.SetHolds(restoreHolds{held: heldHash})

	svc := NewService(nil, syncManager, Config{WorkerCount: 1, DataDir: t.TempDir()}, nil)
	plan := &RestorePlan{Mode: RestoreModeComplete, InstanceID: instance.ID, Torrents: TorrentPlan{Delete: []string{held, free}}}
	applied := RestoreApplied{}
	var errs []RestoreError
	_, err = svc.applyTorrentPlan(t.Context(), plan, &applied, &errs, nil, RestoreOptions{}, svc.trackRestore(instance.ID, 0))

	require.NoError(t, err)
	require.Equal(t, []string{free}, applied.Torrents.Deleted)
	require.Len(t, errs, 1)
	require.Equal(t, "delete_torrent", errs[0].Operation)
	require.Equal(t, held, errs[0].Target)
	require.Contains(t, errs[0].Message, "a Transfer holds this torrent")
	require.True(t, stub.Has(held), "the held torrent stays")
	require.False(t, stub.Has(free), "the rest of the plan is applied")
}
