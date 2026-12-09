// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/pkg/infohash"
)

func TestTheHourlyPassDropsAnEntryOnceQuiSeesOneOfItsTorrentsGone(t *testing.T) {
	for _, tc := range []struct {
		name  string
		setup func(r *rig, pack show, crossSeed string) (instanceID int, hash string)
		kept  bool
	}{
		{name: "both torrents stay", kept: true},
		{name: "the cross-seed left the source", setup: func(r *rig, _ show, crossSeed string) (int, string) {
			r.src.DeleteElsewhereKeepFiles(crossSeed)
			return r.source.ID, crossSeed
		}},
		{name: "the moved torrent left the target", setup: func(r *rig, pack show, crossSeed string) (int, string) {
			r.dst.DeleteElsewhereKeepFiles(pack.hash)
			return r.source.ID, crossSeed
		}},
		{name: "qui cannot read the target", kept: true, setup: func(r *rig, pack show, crossSeed string) (int, string) {
			offline, err := r.instances.Create(r.t.Context(), "offline", "http://127.0.0.1:1", "", "", nil, nil, false, new(false))
			require.NoError(r.t, err)
			entry := r.store.LeftCrossSeeds(r.source.ID, mustParse(r.t, crossSeed))[0]
			entry.TargetInstanceID = offline.ID
			require.NoError(r.t, r.store.ForgetLeft(r.t.Context(), r.source.ID, []infohash.Hash{entry.Hash}))
			require.NoError(r.t, r.store.Leave(r.t.Context(), []transfer.LeftCrossSeed{entry}))
			return r.source.ID, crossSeed
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newLeftRig(t)
			pack := newPack(t)
			r.seed(pack)
			crossSeed := r.seedLinkedEpisode(pack)
			r.movePackAndLeave(pack, transfer.AfterKeepSeeding)
			instanceID, hash := r.source.ID, crossSeed
			if tc.setup != nil {
				instanceID, hash = tc.setup(r, pack, crossSeed)
			}
			r.readBoth()

			r.restart()

			left := r.store.LeftCrossSeeds(instanceID, mustParse(t, hash))
			if tc.kept {
				require.NotEmpty(t, left)
				return
			}
			require.Empty(t, left)
		})
	}
}

func TestTheHourlyPassKeepsAnEntryUntilASyncAfterItShowsTheTorrentGone(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedLinkedEpisode(pack)
	r.setClock(time.Now().Add(time.Hour))
	r.movePackAndLeave(pack, transfer.AfterKeepSeeding)
	r.src.DeleteElsewhereKeepFiles(crossSeed)
	r.readBoth()

	r.restart()

	require.NotEmpty(t, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed)), "the last sync is older than the entry")
}

func TestAnEntryGoesWithItsInstance(t *testing.T) {
	for _, side := range []string{"source", "target"} {
		t.Run(side, func(t *testing.T) {
			r := newLeftRig(t)
			pack := newPack(t)
			r.seed(pack)
			crossSeed := r.seedLinkedEpisode(pack)
			r.movePackAndLeave(pack, transfer.AfterKeepSeeding)
			require.NotEmpty(t, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed)))
			deleted := r.source.ID
			if side == "target" {
				deleted = r.target.ID
			}

			_, err := r.instances.Create(t.Context(), "third", "http://127.0.0.1:1", "", "", nil, nil, false, new(false))
			require.NoError(t, err)
			require.NoError(t, r.instances.Delete(t.Context(), deleted))

			store, err := transfer.NewStore(t.Context(), r.db)
			require.NoError(t, err)
			require.Empty(t, store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed)), "the database drops the entry with the instance")
			closeService(t, r.svc)
			r.start()
			require.Empty(t, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed)), "the hourly pass drops the copy in memory")
		})
	}
}

func TestTheStoreKeepsTheEntriesOfLeftCrossSeedsPostgresIntegration(t *testing.T) {
	t.Parallel()

	engines(t, func(t *testing.T, db *database.DB) {
		instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
		require.NoError(t, err)
		var ids [2]int
		for i, name := range []string{"seedbox", "homelab"} {
			inst, err := instances.Create(t.Context(), name, "http://example.invalid", "", "", nil, nil, false, nil)
			require.NoError(t, err)
			ids[i] = inst.ID
		}
		source, target := ids[0], ids[1]
		store := open(t, db)
		at := time.Date(2026, 11, 16, 19, 0, 0, 0, time.UTC)
		entry := transfer.LeftCrossSeed{SourceInstanceID: source, Hash: hashOf("cross"), TargetInstanceID: target, MovedHash: hashOf("pack"), CreatedAt: at}
		other := entry
		other.MovedHash = hashOf("season")
		require.NoError(t, store.Leave(t.Context(), []transfer.LeftCrossSeed{entry, other}))
		entry.SeparateCopy, entry.CreatedAt = true, at.Add(time.Hour)
		require.NoError(t, store.Leave(t.Context(), []transfer.LeftCrossSeed{entry}), "a later Transfer of the same torrent replaces the entry")

		got := open(t, db).LeftCrossSeeds(source, hashOf("cross"))
		for i := range got {
			got[i].CreatedAt = got[i].CreatedAt.UTC()
		}
		require.ElementsMatch(t, []transfer.LeftCrossSeed{entry, other}, got)

		require.NoError(t, store.ForgetLeft(t.Context(), source, []infohash.Hash{hashOf("cross")}))
		require.Empty(t, store.LeftCrossSeeds(source, hashOf("cross")))
		require.Empty(t, open(t, db).LeftCrossSeeds(source, hashOf("cross")))
	})
}

func TestALinkedCrossSeedThatArrivedWhileATransferWaitedGetsAnEntryWithEveryAfter(t *testing.T) {
	for _, after := range transfer.Afters {
		t.Run(string(after), func(t *testing.T) {
			q := newQueuedRigOn(t, onDisk, overSFTP)
			s := newShow(t, showName)
			q.seed(s)
			req := q.request(s)
			req.LeaveCrossSeeds = true
			req.Options.After = after
			id := q.start(req)
			_, crossSeed := q.seedHardlinkedCrossSeed(s)

			record := q.ran(id)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.NotContains(t, logOf(record), "0 cross-seeds stay")
			require.Len(t, q.store.LeftCrossSeeds(q.source.ID, mustParse(t, crossSeed)), 1)
		})
	}
}

func TestTheHourlyPassKeepsTheOtherEntryOfACrossSeedWhenItDropsOne(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedLinkedEpisode(pack)
	r.movePackAndLeave(pack, transfer.AfterKeepSeeding)
	offline, err := r.instances.Create(t.Context(), "offline", "http://127.0.0.1:1", "", "", nil, nil, false, new(false))
	require.NoError(t, err)
	other := r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed))[0]
	other.TargetInstanceID = offline.ID
	require.NoError(t, r.store.Leave(t.Context(), []transfer.LeftCrossSeed{other}))
	r.dst.DeleteElsewhereKeepFiles(pack.hash)
	r.readBoth()

	closeService(t, r.svc)
	r.start()

	require.Equal(t, []transfer.LeftCrossSeed{other}, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed)))
}

func TestALinkedCrossSeedThatArrivedWhileATransferTorrentWaitedGetsAnEntry(t *testing.T) {
	q := newQueuedRigOn(t, onDisk, onDisk)
	q.connect()
	s := newShow(t, showName)
	q.seed(s)
	req := q.request(s)
	req.Options.ForcedWay = transfer.WayBitTorrent
	req.Options.After = transfer.AfterKeepSeeding
	id := q.start(req)
	_, crossSeed := q.seedHardlinkedCrossSeed(s)

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Contains(t, logOf(record), "1 cross-seed stays on seedbox. It keeps its own files through hardlinks, and a Transfer torrent cannot make hardlinks.")
	require.Len(t, q.store.LeftCrossSeeds(q.source.ID, mustParse(t, crossSeed)), 1)
}
