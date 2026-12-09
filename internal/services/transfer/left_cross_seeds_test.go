// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

const extra = "Show.S01E02.nfo"

func under(dir, p string) bool {
	rel, err := filepath.Rel(dir, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func newLeftRig(t *testing.T, options ...func(*transfer.Config)) *rig {
	t.Helper()
	r := newRigOn(t, onDisk, onDisk, options...)
	r.disk.sameFilesystem = func(p1, p2 string) bool { return under(r.srcDir, p1) == under(r.srcDir, p2) }
	return r
}

func (r *rig) seedLinkedEpisode(pack show, more ...qbtstub.ContentFile) string {
	r.t.Helper()
	folder := filepath.Join(r.srcDir, "links", showName)
	require.NoError(r.t, os.MkdirAll(folder, 0o755))
	require.NoError(r.t, os.Link(filepath.Join(r.srcDir, showName, episode2), filepath.Join(folder, episode2)))
	files := make([]qbtstub.ContentFile, 0, 1+len(more))
	files = append(files, qbtstub.ContentFile{Path: episode2, Data: pack.files[episode2]})
	for _, f := range more {
		if _, linked := pack.files[f.Path]; linked {
			require.NoError(r.t, os.Link(filepath.Join(r.srcDir, showName, f.Path), filepath.Join(folder, f.Path)))
		} else {
			require.NoError(r.t, os.WriteFile(filepath.Join(folder, f.Path), f.Data, 0o600))
		}
		files = append(files, f)
	}
	data, hash := qbtstub.NewContentTorrent(r.t, showName, 16, files...)
	r.src.Seed(data, r.srcPath("links"))
	return hash
}

func (r *rig) movePackAndLeave(pack show, after transfer.After) {
	r.t.Helper()
	req := r.request(pack)
	req.LeaveCrossSeeds = true
	req.Options.After = after
	record := r.run(req)
	require.Equal(r.t, transfer.StateDone, record.State, record.FailureReason)
}

func (r *rig) laterRequest(hash string) transfer.Request {
	req := transfer.Request{SourceInstanceID: r.source.ID, Hash: hash, TargetInstanceID: r.target.ID}
	req.Placement.SavePath = transfer.Given(filepath.Join(r.dstDir, "cross-seeds"))
	return req
}

func (r *rig) written(name string) int64 {
	writes, _ := r.disk.log()
	var n int64
	for _, w := range writes {
		if strings.Contains(w.name, name) {
			n += w.n
		}
	}
	return n
}

func TestALaterTransferOfALeftCrossSeedLinksToTheFilesOnTheTarget(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedLinkedEpisode(pack)
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	movedFile := filepath.Join(r.dstDir, showName, episode2)

	req := r.laterRequest(crossSeed)
	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)
	require.Equal(t, 1, preview.Linked)
	before, _ := r.disk.log()
	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	landed := filepath.Join(r.dstDir, "cross-seeds", showName, episode2)
	require.True(t, sameFile(t, landed, movedFile), "the file of the cross-seed is a hardlink of the file of the moved torrent")
	writes, _ := r.disk.log()
	require.Len(t, writes, len(before), "the copy step moves no bytes")
	require.Contains(t, logOf(record), "1 file (36 B) is already on homelab from an earlier Transfer")
	require.True(t, r.seeding(r.target.ID, crossSeed))
	require.False(t, r.src.Has(crossSeed))
	_, err = os.Stat(filepath.Join(r.srcDir, "links", showName))
	require.ErrorIs(t, err, os.ErrNotExist, "the source ends without the files of the cross-seed")
	require.Empty(t, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed)), "the entry goes with the cross-seed")
}

func (r *rig) landed(name string) string {
	return filepath.Join(r.dstDir, "cross-seeds", showName, name)
}

func (r *rig) moved(name string) string {
	return filepath.Join(r.dstDir, showName, name)
}

func TestATransferRemembersTheHardlinkedCrossSeedsThatStay(t *testing.T) {
	for _, after := range transfer.Afters {
		t.Run(string(after), func(t *testing.T) {
			r := newLeftRig(t)
			pack := newPack(t)
			r.seed(pack)
			linked := r.seedLinkedEpisode(pack)
			atPath := r.seedEpisodeOf(pack, episode1)

			r.movePackAndLeave(pack, after)

			require.Equal(t, []transfer.LeftCrossSeed{{SourceInstanceID: r.source.ID, Hash: mustParse(t, linked), TargetInstanceID: r.target.ID,
				MovedHash: mustParse(t, pack.hash), SeparateCopy: true, CreatedAt: clock}}, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, linked)))
			require.Empty(t, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, atPath)), "a cross-seed at the same path gets no entry")
		})
	}
}

func TestALaterTransferLinksTheSharedFilesAndCopiesTheOthers(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	nfo := numbered("NFO", 10)
	crossSeed := r.seedLinkedEpisode(pack, qbtstub.ContentFile{Path: extra, Data: nfo})
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	before := r.written(episode2)

	record := r.run(r.laterRequest(crossSeed))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.True(t, sameFile(t, r.landed(episode2), r.moved(episode2)), "the file that shares a piece with the copied file stays a link")
	require.Equal(t, before, r.written(episode2), "qui writes nothing into the linked file")
	require.Equal(t, int64(len(nfo)), r.written(extra), "qui copies only the file that the moved torrent lacks")
	require.Equal(t, map[string]string{episode2: string(pack.files[episode2]), extra: string(nfo)}, tree(t, filepath.Join(r.dstDir, "cross-seeds", showName)))
	_, err := os.Stat(filepath.Join(r.srcDir, "links", showName))
	require.ErrorIs(t, err, os.ErrNotExist)
}

func TestALaterTransferCopiesALinkedFileThatFailsTheCheck(t *testing.T) {
	for _, tc := range []struct {
		name  string
		small bool
		log   string
	}{
		{name: "a file of the moved torrent with the same size and other bytes", log: "The link of " + showName + "/" + episode2 + " on homelab failed the check"},
		{name: "a file smaller than one piece with other bytes", small: true, log: "The link of " + showName + "/" + extra + " on homelab differs from the file on seedbox"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newLeftRig(t)
			nfo := numbered("NFO", 10)
			pack := packOf(t,
				qbtstub.ContentFile{Path: episode1, Data: numbered("E01", 40)},
				qbtstub.ContentFile{Path: episode2, Data: numbered("E02", 36)},
				qbtstub.ContentFile{Path: extra, Data: nfo})
			r.seed(pack)
			crossSeed := r.seedLinkedEpisode(pack, qbtstub.ContentFile{Path: extra, Data: nfo})
			r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
			changed := episode2
			if tc.small {
				changed = extra
			}
			other := []byte(strings.Repeat("x", len(pack.files[changed])))
			require.NoError(t, os.WriteFile(r.moved(changed), other, 0o600))

			record := r.run(r.laterRequest(crossSeed))

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Contains(t, logOf(record), tc.log)
			require.False(t, sameFile(t, r.landed(changed), r.moved(changed)))
			require.Equal(t, string(pack.files[changed]), string(must(os.ReadFile(r.landed(changed)))))
			require.Equal(t, string(other), string(must(os.ReadFile(r.moved(changed)))), "the file of the moved torrent is unchanged")
			if tc.small {
				require.True(t, sameFile(t, r.landed(episode2), r.moved(episode2)), "the file that passed stays a link")
			}
		})
	}
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func TestALaterTransferCopiesWhenItCannotLink(t *testing.T) {
	for _, tc := range []struct {
		name  string
		setup func(r *rig, pack show)
		log   string
	}{
		{name: "the target folder is on another filesystem", setup: func(r *rig, _ show) {
			moved := filepath.Join(r.dstDir, showName)
			r.disk.sameFilesystem = func(p1, p2 string) bool {
				return under(moved, p1) == under(moved, p2) && under(r.srcDir, p1) == under(r.srcDir, p2)
			}
		}, log: "qui cannot link " + showName + "/" + episode2 + " to the file of " + showName + " on homelab, because the two folders are on different filesystems, so it copies the file."},
		{name: "the moved torrent left the target", setup: func(r *rig, pack show) {
			r.dst.DeleteElsewhereKeepFiles(pack.hash)
		}, log: "homelab no longer has the torrent that an earlier Transfer moved there with the same data, so qui copies the files."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newLeftRig(t)
			pack := newPack(t)
			r.seed(pack)
			crossSeed := r.seedLinkedEpisode(pack)
			r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
			tc.setup(r, pack)
			before := r.written(episode2)
			preview, err := r.svc.Preview(t.Context(), r.laterRequest(crossSeed))
			require.NoError(t, err)
			require.Zero(t, preview.Linked, "the summary promises no link")

			record := r.run(r.laterRequest(crossSeed))

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Contains(t, logOf(record), tc.log)
			require.False(t, sameFile(t, r.landed(episode2), r.moved(episode2)))
			require.Equal(t, string(pack.files[episode2]), string(must(os.ReadFile(r.landed(episode2)))))
			require.Equal(t, int64(len(pack.files[episode2])), r.written(episode2)-before, "qui copies the file")
		})
	}
}

func TestALaterTransferWithoutFileAccessToTheTargetPassesEveryFile(t *testing.T) {
	r := newRigOn(t, onDisk, noAccess)
	r.connect()
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedLinkedEpisode(pack)
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	require.Len(t, r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed)), 1, "a cross-seed that a Transfer torrent could not take gets an entry")

	req := r.laterRequest(crossSeed)
	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)
	record := r.run(req)

	require.Zero(t, preview.Linked)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, transfer.WayBitTorrent, record.Way)
	require.Contains(t, logOf(record), "homelab has the data of this torrent from an earlier Transfer, but qui cannot make hardlinks on homelab without file access, "+
		"so the Transfer torrent passes every file.")
	require.False(t, sameFile(t, r.landed(episode2), r.moved(episode2)))
}

func TestALaterTransferKeepsTheSourceFilesWhenTheEarlierTransferMadeNoCopy(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedLinkedEpisode(pack)
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	entry := r.store.LeftCrossSeeds(r.source.ID, mustParse(t, crossSeed))[0]
	entry.SeparateCopy = false
	require.NoError(t, r.store.Leave(t.Context(), []transfer.LeftCrossSeed{entry}))

	record := r.run(r.laterRequest(crossSeed))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.True(t, sameFile(t, r.landed(episode2), r.moved(episode2)))
	require.Contains(t, logOf(record), "36 B stay on seedbox, because qui linked them on homelab to files that an earlier Transfer did not copy there itself.")
	require.Equal(t, map[string]string{episode2: string(pack.files[episode2])}, tree(t, filepath.Join(r.srcDir, "links", showName)))
}

func TestATransferOfSeveralTorrentsCopiesALeftCrossSeed(t *testing.T) {
	r := newLeftRig(t)
	pack := newPack(t)
	r.seed(pack)
	crossSeed := r.seedLinkedEpisode(pack)
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	data, sharer := singleFileTorrent(t, episode2, pack.files[episode2])
	r.src.Seed(data, r.srcPath("links", showName))
	req := r.laterRequest(crossSeed)

	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)
	record := r.run(req)

	require.Zero(t, preview.Linked)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.ElementsMatch(t, []string{crossSeed, sharer}, memberHashes(record))
	require.NotContains(t, logOf(record), "earlier Transfer")
	require.False(t, sameFile(t, r.landed(episode2), r.moved(episode2)))
}
