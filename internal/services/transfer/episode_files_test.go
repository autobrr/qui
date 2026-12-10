// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/filesmanager"
	"github.com/autobrr/qui/internal/services/transfer"
)

func (r *rig) seedEpisodeFileIn(dir string, pack show, name string) string {
	r.t.Helper()
	require.NoError(r.t, os.MkdirAll(filepath.Join(r.srcDir, dir), 0o755))
	require.NoError(r.t, os.Link(r.packFile(name), filepath.Join(r.srcDir, dir, name)))
	data, hash := singleFileTorrent(r.t, name, pack.files[name])
	r.src.Seed(data, r.srcPath(dir))
	return hash
}

func TestASeasonPackMovesWithItsHardlinkedSingleEpisodeCrossSeedInAnotherFolder(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	episode := r.seedEpisodeFileIn("single", pack, episode2)

	record := r.run(r.request(pack))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.ElementsMatch(t, []string{pack.hash, episode}, memberHashes(record))
	require.Equal(t, int64(len(pack.files[episode2])), r.written(episode2), "qui copies the episode once")
	require.True(t, sameFile(t, r.moved(episode2), filepath.Join(r.dstDir, "single", episode2)))
	require.True(t, r.seeding(r.target.ID, episode))
}

func TestASingleEpisodeCrossSeedOfAPackStaysOverBitTorrent(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	episode := r.seedEpisodeFileIn("single", pack, episode2)
	req := r.request(pack)
	req.Options.ForcedWay = transfer.WayBitTorrent

	preview, err := r.svc.Preview(t.Context(), req)

	require.NoError(t, err)
	require.Equal(t, 1, preview.Stay)
	require.Len(t, preview.Members, 1)
	require.NotEqual(t, episode, preview.Members[0].Hash.String())
}

func TestALeftSingleEpisodeCrossSeedOfAPackLinksToTheMovedFileLater(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	episode := r.seedEpisodeFileIn("single", pack, episode2)
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	require.NotEmpty(t, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, episode)))
	before := r.written(episode2)

	record := r.run(r.laterRequest(episode))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, before, r.written(episode2), "the later Transfer copies no byte")
	require.True(t, sameFile(t, r.moved(episode2), filepath.Join(r.dstDir, "cross-seeds", episode2)))
}

func TestThePlanOfAPackSendsNoNewRequestForASingleEpisodeTorrentThatHoldsACopy(t *testing.T) {
	r := newLeftRig(t)
	r.sync.SetFilesManager(filesmanager.NewService(r.db))
	pack := newPack(t)
	r.seed(pack)
	require.NoError(t, os.MkdirAll(filepath.Join(r.srcDir, "library"), 0o755))
	require.NoError(t, os.Link(r.packFile(episode1), filepath.Join(r.srcDir, "library", episode1)))
	require.NoError(t, os.MkdirAll(filepath.Join(r.srcDir, "single"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(r.srcDir, "single", episode2), pack.files[episode2], 0o600))
	data, episode := singleFileTorrent(t, episode2, pack.files[episode2])
	r.src.Seed(data, r.srcPath("single"))
	r.readBoth()
	before := r.readsOfQBittorrent()

	preview, err := r.svc.Preview(t.Context(), r.request(pack))

	require.NoError(t, err)
	require.Len(t, preview.Members, 1, "a copy of the episode shares no file with the pack")
	require.Equal(t, pack.hash, preview.Members[0].Hash.String())
	require.Equal(t, 0, r.src.FileListReads(episode))
	require.Equal(t, map[string]int{"total": 4, "sync/maindata": 1, "app/webapiVersion": 1, "torrents/export": 1, "torrents/files": 1},
		r.since(before).source, "as for a pack alone")
}

func TestABatchThatListsTheSingleEpisodeFirstMovesItsPackToo(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	episode := r.seedEpisodeFileIn("single", pack, episode2)

	b := r.runBatch(r.batch(episode, pack.hash))

	require.Empty(t, b.Skipped)
	for _, row := range r.transfers() {
		require.Equal(t, transfer.StateDone, row.State, row.FailureReason)
	}
	require.True(t, r.seeding(r.target.ID, pack.hash))
	require.True(t, r.seeding(r.target.ID, episode))
}
