// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/infohash"
)

func (r *rig) seedCrossSeedIn(dir string, linkFrom map[string]string, files ...qbtstub.ContentFile) string {
	r.t.Helper()
	folder := filepath.Join(r.srcDir, dir, showName)
	for _, f := range files {
		at := filepath.Join(folder, f.Path)
		require.NoError(r.t, os.MkdirAll(filepath.Dir(at), 0o755))
		if from, ok := linkFrom[f.Path]; ok {
			require.NoError(r.t, os.Link(from, at))
		} else {
			require.NoError(r.t, os.WriteFile(at, f.Data, 0o600))
		}
	}
	data, hash := qbtstub.NewContentTorrent(r.t, showName, 16, files...)
	r.src.Seed(data, r.srcPath(dir))
	return hash
}

func (r *rig) packFile(name string) string {
	return filepath.Join(r.srcDir, showName, name)
}

func (r *rig) landedIn(dir, name string) string {
	return filepath.Join(r.dstDir, "cross-seeds", dir, showName, name)
}

func requireGone(t *testing.T, paths ...string) {
	t.Helper()
	for _, p := range paths {
		_, err := os.Stat(p)
		require.ErrorIs(t, err, os.ErrNotExist, p)
	}
}

func TestALaterTransferOfSeveralLeftCrossSeedsLinksTheFilesOfEach(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	first := r.seedLinkedEpisode(pack)
	second := r.seedCrossSeedIn("others", map[string]string{episode1: r.packFile(episode1), episode2: r.packFile(episode2)},
		qbtstub.ContentFile{Path: episode1, Data: pack.files[episode1]}, qbtstub.ContentFile{Path: episode2, Data: pack.files[episode2]})
	data, sibling := qbtstub.NewContentTorrent(t, showName, 32, qbtstub.ContentFile{Path: episode2, Data: pack.files[episode2]})
	r.src.Seed(data, r.srcPath("links"))
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	req := r.laterRequest(first)

	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)
	before, _ := r.disk.log()
	record := r.run(req)

	require.Equal(t, 3, preview.Linked)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.ElementsMatch(t, []string{first, second, sibling}, memberHashes(record))
	require.True(t, sameFile(t, r.landedIn("links", episode2), r.moved(episode2)))
	require.True(t, sameFile(t, r.landedIn("others", episode1), r.moved(episode1)))
	require.True(t, sameFile(t, r.landedIn("others", episode2), r.moved(episode2)))
	writes, _ := r.disk.log()
	require.Len(t, writes, len(before), "the copy step moves no bytes")
	require.Contains(t, logOf(record), "3 files (112 B) are already on homelab from an earlier Transfer")
	requireGone(t, filepath.Join(r.srcDir, "links", showName), filepath.Join(r.srcDir, "others", showName))
	require.False(t, r.src.Has(first))
	require.False(t, r.src.Has(second))
	require.False(t, r.src.Has(sibling))
}

func TestALaterTransferLinksOnlyTheTorrentWithAnEntryAndCopiesTheOther(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	left := r.seedLinkedEpisode(pack)
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	added := r.seedCrossSeedIn("others", map[string]string{episode2: filepath.Join(r.srcDir, "links", showName, episode2)},
		qbtstub.ContentFile{Path: episode1, Data: pack.files[episode1]}, qbtstub.ContentFile{Path: episode2, Data: pack.files[episode2]})
	req := r.laterRequest(left)
	before := r.written(episode2)

	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)
	record := r.run(req)

	require.Equal(t, 1, preview.Linked)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.ElementsMatch(t, []string{left, added}, memberHashes(record))
	require.True(t, sameFile(t, r.landedIn("links", episode2), r.moved(episode2)))
	require.True(t, sameFile(t, r.landedIn("others", episode2), r.moved(episode2)), "qui copies no second copy of a file that it linked")
	require.Equal(t, before, r.written(episode2))
	require.False(t, sameFile(t, r.landedIn("others", episode1), r.moved(episode1)), "the torrent without an entry is copied")
	require.Equal(t, string(pack.files[episode1]), string(must(os.ReadFile(r.landedIn("others", episode1)))))
}

func TestATransferBatchLinksEachLeftCrossSeed(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	first := r.seedLinkedEpisode(pack)
	second := r.seedCrossSeedIn("others", map[string]string{episode1: r.packFile(episode1)}, qbtstub.ContentFile{Path: episode1, Data: pack.files[episode1]})
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	req := r.batch(first, second)
	req.Placement.SavePath = transfer.Given(filepath.Join(r.dstDir, "cross-seeds"))
	before, _ := r.disk.log()

	b := r.runBatch(req)

	require.Equal(t, 2, b.Transfers)
	for _, row := range r.transfers() {
		require.Equal(t, transfer.StateDone, row.State)
	}
	require.True(t, sameFile(t, r.landed(episode2), r.moved(episode2)))
	require.True(t, sameFile(t, r.landed(episode1), r.moved(episode1)))
	writes, _ := r.disk.log()
	require.Len(t, writes, len(before), "the copy steps move no bytes")
	requireGone(t, filepath.Join(r.srcDir, "links", showName), filepath.Join(r.srcDir, "others", showName))
}

func TestTheSummaryOfABatchCountsTheLeftCrossSeedsWithNoRequestMore(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	first := r.seedLinkedEpisode(pack)
	second := r.seedCrossSeedIn("others", map[string]string{episode1: r.packFile(episode1)}, qbtstub.ContentFile{Path: episode1, Data: pack.files[episode1]})
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	req := r.batch(append(r.seedItems(1), first, second)...)
	_, err := r.svc.BatchSummary(t.Context(), req)
	require.NoError(t, err)

	before := r.readsOfQBittorrent()
	linked, err := r.svc.BatchSummary(t.Context(), req)
	require.NoError(t, err)
	withEntries := r.since(before)
	entries := slices.Concat(r.store.LeftCrossSeeds(r.source.ID, mustParse(t, first)), r.store.LeftCrossSeeds(r.source.ID, mustParse(t, second)))
	require.NoError(t, r.store.ForgetLeft(t.Context(), r.source.ID, infohash.ParseAll([]string{first, second})))
	before = r.readsOfQBittorrent()
	plain, err := r.svc.BatchSummary(t.Context(), req)
	require.NoError(t, err)

	require.Equal(t, 2, linked.Linked)
	require.Zero(t, plain.Linked)
	require.NoError(t, r.store.Leave(t.Context(), entries))
	req.Options.ForcedWay = transfer.WayBitTorrent
	overBitTorrent, err := r.svc.BatchSummary(t.Context(), req)
	require.NoError(t, err)
	require.Zero(t, overBitTorrent.Linked, "a Transfer over BitTorrent links no file")
	require.Equal(t, r.since(before), withEntries, "the count reads only qui's memory")
}

func TestALaterTransferRemovesTheSourceFilesOfACrossSeedWhoseEarlierTransferMadeItsOwnCopy(t *testing.T) {
	for _, retried := range []bool{false, true} {
		t.Run(map[bool]string{false: "in one run", true: "after a retry"}[retried], func(t *testing.T) {
			r := newLeftRig(t)
			pack := newPack(t)
			r.seed(pack)
			first := r.seedLinkedEpisode(pack)
			second := r.seedCrossSeedIn("others", map[string]string{episode1: r.packFile(episode1), episode2: r.packFile(episode2)},
				qbtstub.ContentFile{Path: episode1, Data: pack.files[episode1]}, qbtstub.ContentFile{Path: episode2, Data: pack.files[episode2]})
			r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
			require.True(t, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, first))[0].SeparateCopy)
			entry := r.store.LeftCrossSeeds(r.source.ID, mustParse(t, second))[0]
			entry.SeparateCopy = false
			require.NoError(t, r.store.Leave(t.Context(), []transfer.LeftCrossSeed{entry}))
			if retried {
				r.rejectOneDelete()
			}

			record := r.run(r.laterRequest(first))
			if retried {
				require.Equal(t, transfer.FailureTemporary, record.FailureClass, record.FailureReason)
				record = r.retry(record.ID)
			}

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.ElementsMatch(t, []string{first, second}, memberHashes(record))
			requireGone(t, filepath.Join(r.srcDir, "links", showName))
			require.Equal(t, map[string]string{episode1: string(pack.files[episode1]), episode2: string(pack.files[episode2])},
				tree(t, filepath.Join(r.srcDir, "others", showName)), "only the files that the earlier Transfer did not copy itself stay")
		})
	}
}

func TestTheSummaryCountsTwoLinksWhosePathsDifferOnlyInCase(t *testing.T) {
	r := newLeftRig(t)
	if ignoresCase(t, r.srcDir) {
		t.Skip("the source ignores case, so its lowercase folder is the one seedLinkedEpisode creates")
	}
	pack := newPack(t)
	r.seed(pack)
	first := r.seedLinkedEpisode(pack)
	folder := filepath.Join(r.srcDir, "links", strings.ToLower(showName))
	require.NoError(t, os.MkdirAll(folder, 0o755))
	require.NoError(t, os.Link(r.packFile(episode2), filepath.Join(folder, episode2)))
	data, _ := qbtstub.NewContentTorrent(t, strings.ToLower(showName), 16, qbtstub.ContentFile{Path: episode2, Data: pack.files[episode2]})
	r.src.Seed(data, r.srcPath("links"))
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	req := r.laterRequest(first)

	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)
	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Len(t, record.Members, 2)
	require.Contains(t, logOf(record), "2 files (72 B) are already on homelab")
	require.Equal(t, 2, preview.Linked, "a case-sensitive target holds both links")
}
