// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/infohash"
)

func (r *rig) rejectOneDelete() {
	rejected := false
	r.src.SetOnWrite(func(endpoint string) {
		r.src.Reject = 0
		if endpoint == "torrents/delete" && !rejected {
			rejected = true
			r.src.Reject = http.StatusInternalServerError
		}
	})
}

func (r *rig) rejectOneTargetAdd() {
	rejected := false
	r.dst.SetOnWrite(func(endpoint string) {
		r.dst.Reject = 0
		if endpoint == "torrents/add" && !rejected {
			rejected = true
			r.dst.Reject = http.StatusInternalServerError
		}
	})
}

func (r *rig) retry(id int64) *transfer.Record {
	r.t.Helper()
	r.setClock(clock.Add(time.Hour))
	r.svc.Wake()
	r.svc.Wait()
	return r.get(id)
}

func TestARetriedRemovalOfALinkedCrossSeedRemovesItsSourceFilesAfterItsEntryWent(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedLinkedEpisode(pack)
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	r.rejectOneDelete()

	failed := r.run(r.laterRequest(crossSeed))
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	require.NoError(t, r.store.ForgetLeft(t.Context(), r.source.ID, []infohash.Hash{mustParse(t, crossSeed)}), "the hourly pass drops the entry")
	done := r.retry(failed.ID)

	require.Equal(t, transfer.StateDone, done.State, done.FailureReason)
	require.True(t, sameFile(t, r.landed(episode2), r.moved(episode2)))
	_, err := os.Stat(filepath.Join(r.srcDir, "links", showName))
	require.ErrorIs(t, err, os.ErrNotExist, "the source ends without the files of the cross-seed")
}

func TestARetriedRemovalRemovesTheSourceFileOfALinkThatFellBackToACopy(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedLinkedEpisode(pack)
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	entry := r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed))[0]
	entry.SeparateCopy = false
	require.NoError(t, r.store.Leave(t.Context(), []transfer.LeftCrossSeed{entry}))
	moved := filepath.Join(r.dstDir, showName)
	r.disk.sameFilesystem = func(p1, p2 string) bool {
		return under(moved, p1) == under(moved, p2) && under(r.srcDir, p1) == under(r.srcDir, p2)
	}
	r.rejectOneDelete()

	failed := r.run(r.laterRequest(crossSeed))
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	done := r.retry(failed.ID)

	require.Equal(t, transfer.StateDone, done.State, done.FailureReason)
	require.False(t, sameFile(t, r.landed(episode2), r.moved(episode2)), "qui copied the file")
	_, err := os.Stat(filepath.Join(r.srcDir, "links", showName))
	require.ErrorIs(t, err, os.ErrNotExist, "the source ends without the copied file")
}

func TestARetryThatLinksFromTheSourceAgainPlacesAFileThatItsFirstTryLinkedOnTheTarget(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedLinkedEpisode(pack)
	split := r.disk.sameFilesystem
	r.disk.sameFilesystem = func(string, string) bool { return true }
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	r.disk.sameFilesystem = split
	r.rejectOneTargetAdd()

	failed := r.run(r.laterRequest(crossSeed))
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	r.disk.sameFilesystem = func(string, string) bool { return true }
	done := r.retry(failed.ID)

	require.Equal(t, transfer.StateDone, done.State, done.FailureReason)
	require.True(t, sameFile(t, r.landed(episode2), r.moved(episode2)))
}

func TestARetryKeepsTheSourceFilesOfLinksToDataThatTheEarlierTransferDidNotCopy(t *testing.T) {
	for name, reject := range map[string]func(*rig){
		"after the delete on the source fails": (*rig).rejectOneDelete,
		"after the check on the target fails":  (*rig).rejectOneTargetAdd,
	} {
		t.Run(name, func(t *testing.T) {
			r := newLeftRig(t)
			pack := newPack(t)
			r.seed(pack)
			crossSeed := r.seedLinkedEpisode(pack, qbtstub.ContentFile{Path: episode1, Data: pack.files[episode1]})
			r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
			entry := r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed))[0]
			entry.SeparateCopy = false
			require.NoError(t, r.store.Leave(t.Context(), []transfer.LeftCrossSeed{entry}))
			reject(r)

			failed := r.run(r.laterRequest(crossSeed))
			require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
			done := r.retry(failed.ID)

			require.Equal(t, transfer.StateDone, done.State, done.FailureReason)
			for _, name := range []string{episode1, episode2} {
				require.True(t, sameFile(t, r.landed(name), r.moved(name)))
			}
			require.Equal(t, map[string]string{episode1: string(pack.files[episode1]), episode2: string(pack.files[episode2])},
				tree(t, filepath.Join(r.srcDir, "links", showName)))
		})
	}
}

func TestARetryKeepsTheSourceFilesOfEveryTorrentWhoseLinksPassedWhenAnotherLinkFailed(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	first := r.seedLinkedEpisode(pack)
	second := r.seedCrossSeedIn("others", map[string]string{episode1: r.packFile(episode1), episode2: r.packFile(episode2)},
		qbtstub.ContentFile{Path: episode1, Data: pack.files[episode1]}, qbtstub.ContentFile{Path: episode2, Data: pack.files[episode2]})
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	for _, hash := range []string{first, second} {
		entry := r.store.LeftCrossSeeds(r.source.ID, mustParse(t, hash))[0]
		entry.SeparateCopy = false
		require.NoError(t, r.store.Leave(t.Context(), []transfer.LeftCrossSeed{entry}))
	}
	require.NoError(t, os.WriteFile(r.moved(episode1), []byte(strings.Repeat("x", len(pack.files[episode1]))), 0o600))
	r.rejectOneDelete()

	failed := r.run(r.laterRequest(first))
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	done := r.retry(failed.ID)

	require.Equal(t, transfer.StateDone, done.State, done.FailureReason)
	require.Equal(t, map[string]string{episode2: string(pack.files[episode2])}, tree(t, filepath.Join(r.srcDir, "links", showName)))
	require.Equal(t, map[string]string{episode2: string(pack.files[episode2])}, tree(t, filepath.Join(r.srcDir, "others", showName)),
		"the linked file stays and the copied file goes")
}
