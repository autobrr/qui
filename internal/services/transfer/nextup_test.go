// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

const (
	replanned = "The source changed while the Transfer waited"
	otherShow = "Other.Show.S02.720p-GRP"
)

type queued struct {
	*rig
	release func()
	claimed atomic.Pointer[func() bool]
	held    atomic.Bool
}

func newQueuedRig(t *testing.T) *queued {
	t.Helper()
	return newQueuedRigOn(t, overSFTP, onDisk)
}

func newQueuedRigOn(t *testing.T, source, target side) *queued {
	t.Helper()
	q := &queued{rig: newRigOn(t, source, target, func(c *transfer.Config) { c.PerSource = 1 })}
	q.disk.otherFilesystem = true
	other := newShow(t, otherShow)
	write(t, filepath.Join(q.srcDir, otherShow), other.files)
	q.src.Seed(other.data, q.srcPath())
	copying, held := make(chan struct{}), make(chan struct{})
	q.release = sync.OnceFunc(func() { close(held) })
	t.Cleanup(q.release)
	var once sync.Once
	q.disk.onWrite = func(string) {
		once.Do(func() { close(copying) })
		<-held
		if claimed := q.claimed.Load(); claimed != nil {
			q.held.Store((*claimed)())
		}
	}
	_, err := q.svc.Start(t.Context(), q.request(other))
	require.NoError(t, err)
	<-copying
	return q
}

func (q *queued) start(req transfer.Request) int64 {
	q.t.Helper()
	id, err := q.svc.Start(q.t.Context(), req)
	require.NoError(q.t, err)
	return id
}

func (q *queued) ran(id int64) *transfer.Record {
	q.t.Helper()
	q.release()
	q.svc.Wait()
	return q.get(id)
}

func (q *queued) moveOnSource(hash, from, to string) {
	q.t.Helper()
	require.NoError(q.t, os.MkdirAll(filepath.Join(q.srcDir, to), 0o755))
	require.NoError(q.t, os.Rename(filepath.Join(q.srcDir, from, showName), filepath.Join(q.srcDir, to, showName)))
	q.src.Edit(hash, func(t *qbtstub.Torrent) { t.SavePath = q.srcPath(to) })
}

func (q *queued) tree(dir string) map[string]string {
	q.t.Helper()
	out := tree(q.t, dir)
	for name := range out {
		if strings.HasPrefix(name, otherShow+"/") {
			delete(out, name)
		}
	}
	return out
}

func (q *queued) heldDuringItsCopy(hash string) {
	claimed := func() bool { return q.store.IsClaimed(q.source.ID, mustParse(q.t, hash)) }
	q.claimed.Store(&claimed)
}

func TestATransferThatWaitedRunsWithTheNewFactsOfTheSource(t *testing.T) {
	t.Run("the torrent moved", func(t *testing.T) {
		q := newQueuedRig(t)
		s := newShow(t, showName)
		q.seed(s)
		id := q.start(q.request(s))
		q.moveOnSource(s.hash, "", "moved")

		record := q.ran(id)

		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.Contains(t, logOf(record), replanned+": "+showName+" moved. qui planned the Transfer again.")
		require.Equal(t, q.srcPath("moved"), record.Members[0].SourceSavePath)
		require.Equal(t, contents(s, showName), q.tree(q.dstDir))
		require.False(t, q.src.Has(s.hash))
		require.Empty(t, q.tree(q.srcDir), "qui removed the files from the new folder")
	})

	t.Run("the category changed", func(t *testing.T) {
		q := newQueuedRig(t)
		q.dst.AddCategory("tv", filepath.Join(q.dstDir, "tv"))
		q.dst.AddCategory("archive", filepath.Join(q.dstDir, "archive"))
		s := newShow(t, showName)
		q.seed(s)
		q.categoryAndTags(s.hash, "tv")
		req := q.request(s)
		req.Placement = fromSource
		id := q.start(req)
		q.categoryAndTags(s.hash, "archive")

		record := q.ran(id)

		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.Contains(t, logOf(record), replanned+": the category of "+showName+" changed.")
		require.Equal(t, contents(s, "archive/"+showName), q.tree(q.dstDir))
		require.Equal(t, "archive", q.landedWith(q.dst, s.hash).category)
	})
}

func TestACrossSeedThatArrivedWhileATransferWaitedMovesWithIt(t *testing.T) {
	t.Run("at the same path", func(t *testing.T) {
		q := newQueuedRig(t)
		pack := newPack(t)
		q.seed(pack)
		id := q.start(q.request(pack))
		episode := q.seedEpisodeOf(pack, episode2)

		record := q.ran(id)

		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.ElementsMatch(t, []string{pack.hash, episode}, memberHashes(record))
		require.Contains(t, logOf(record), replanned+": the cross-seed "+episode2+" arrived.")
		require.True(t, q.seeding(q.target.ID, episode))
		require.False(t, q.src.Has(episode))
	})

	t.Run("hardlinked in another folder", func(t *testing.T) {
		q := newQueuedRigOn(t, onDisk, overSFTP)
		s := newShow(t, showName)
		q.seed(s)
		id := q.start(q.request(s))
		_, crossSeed := q.seedHardlinkedCrossSeed(s)

		record := q.ran(id)

		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.ElementsMatch(t, []string{s.hash, crossSeed}, memberHashes(record))
		require.True(t, q.seeding(q.target.ID, crossSeed))
		require.False(t, q.src.Has(crossSeed))
		require.Empty(t, q.tree(q.srcDir))
	})
}

func TestANewCrossSeedThatQuiCannotTakeStaysAndTheTransferRuns(t *testing.T) {
	incomplete := func(q *queued, crossSeed string) {
		q.src.Edit(crossSeed, func(t *qbtstub.Torrent) { t.Incomplete = true })
	}
	for _, tc := range []struct {
		name    string
		stay    func(q *queued, crossSeed string)
		reason  string
		moved   bool
		replans bool
	}{
		{name: "it is not complete", stay: incomplete, reason: "Only complete torrents can move, and " + episode2 + " is not complete."},
		{name: "another Transfer holds it", stay: func(q *queued, crossSeed string) { q.hold(crossSeed) }, reason: "Another Transfer holds the torrent."},
		{name: "the plan refuses it", replans: true, stay: func(q *queued, crossSeed string) {
			data, _ := singleFileTorrent(q.t, episode2, newPack(q.t).files[episode2])
			write(q.t, filepath.Join(q.dstDir, "elsewhere"), map[string][]byte{episode2: newPack(q.t).files[episode2]})
			q.dst.Seed(data, filepath.Join(q.dstDir, "elsewhere"))
		}, reason: "Already on the target: homelab has " + episode2 + ", which shares the files of this torrent."},
		{name: "the plan refuses it after the torrent moved", moved: true, stay: func(q *queued, crossSeed string) {
			data, _ := singleFileTorrent(q.t, episode2, newPack(q.t).files[episode2])
			write(q.t, filepath.Join(q.dstDir, "elsewhere"), map[string][]byte{episode2: newPack(q.t).files[episode2]})
			q.dst.Seed(data, filepath.Join(q.dstDir, "elsewhere"))
		}, reason: "Already on the target: homelab has " + episode2 + ", which shares the files of this torrent."},
		{name: "it is not complete after the torrent moved", moved: true, stay: incomplete,
			reason: "Only complete torrents can move, and " + episode2 + " is not complete."},
		{name: "another Transfer holds it after the torrent moved", moved: true, stay: func(q *queued, crossSeed string) { q.hold(crossSeed) },
			reason: "Another Transfer holds the torrent."},
		{name: "qui cannot read it", stay: func(q *queued, crossSeed string) {
			q.src.Edit(crossSeed, func(t *qbtstub.Torrent) { t.NoExport = true })
		}, reason: "qui could not read it: export the torrent:"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q := newQueuedRig(t)
			pack := newPack(t)
			q.seed(pack)
			id := q.start(q.request(pack))
			folder := showName
			if tc.moved {
				q.moveOnSource(pack.hash, "", "moved")
				folder = "moved/" + showName
			}
			data, crossSeed := singleFileTorrent(t, episode2, pack.files[episode2])
			q.src.Seed(data, q.srcPath(folder))
			tc.stay(q, crossSeed)
			q.heldDuringItsCopy(crossSeed)

			record := q.ran(id)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, []string{pack.hash}, memberHashes(record))
			require.Contains(t, logOf(record), "The new cross-seed "+episode2+" stays on seedbox. "+tc.reason)
			require.Equal(t, tc.moved, strings.Contains(logOf(record), replanned+": "+showName+" moved"))
			require.Equal(t, tc.moved || tc.replans, strings.Contains(logOf(record), replanned), "qui plans again only for a change that it can take")
			require.True(t, q.src.Has(crossSeed))
			require.False(t, q.src.Has(pack.hash))
			require.Equal(t, string(pack.files[episode2]), q.tree(q.srcDir)[folder+"/"+episode2], "the cross-seed reads its file on the source")
			require.True(t, q.held.Load(), "no other Transfer takes the cross-seed while this one runs")
		})
	}
}

func TestOfTwoNewCrossSeedsTheCompleteOneMovesAndTheOtherStays(t *testing.T) {
	q := newQueuedRig(t)
	pack := newPack(t)
	q.seed(pack)
	id := q.start(q.request(pack))
	complete, partial := q.seedEpisodeOf(pack, episode1), q.seedEpisodeOf(pack, episode2)
	q.src.Edit(partial, func(t *qbtstub.Torrent) { t.Incomplete = true })

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.ElementsMatch(t, []string{pack.hash, complete}, memberHashes(record))
	require.Contains(t, logOf(record), "The new cross-seed "+episode2+" stays on seedbox.")
	require.True(t, q.seeding(q.target.ID, complete))
	require.True(t, q.src.Has(partial))
	require.False(t, q.src.Has(complete))
}

func TestATransferThatWaitedKeepsItsPlanAfterARename(t *testing.T) {
	q := newQueuedRig(t)
	s := newShow(t, showName)
	q.seed(s)
	id := q.start(q.request(s))
	q.renameOnSource(s, "Show.S01E02.mkv", "Show.S01E03.mkv")
	q.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.Name = "Show.S01.REPACK.1080p-GRP" })

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.NotContains(t, logOf(record), replanned)
	require.Equal(t, map[string]string{
		showName + "/Show.S01E01.mkv": string(s.files["Show.S01E01.mkv"]),
		showName + "/Show.S01E03.mkv": string(s.files["Show.S01E02.mkv"]),
	}, q.tree(q.dstDir))
	files, err := q.sync.GetTorrentFiles(t.Context(), q.target.ID, s.hash, qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh()})
	require.NoError(t, err)
	require.Equal(t, showName+"/Show.S01E03.mkv", (*files)[1].Name)
}

func TestATransferThatWaitedLeavesOutACrossSeedThatLeft(t *testing.T) {
	q := newQueuedRig(t)
	pack := newPack(t)
	q.seed(pack)
	episode := q.seedEpisodeOf(pack, episode2)
	id := q.start(q.request(pack))
	require.Len(t, q.get(id).Members, 2)
	q.src.DeleteElsewhereKeepFiles(episode)

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{pack.hash}, memberHashes(record))
	require.Contains(t, logOf(record), replanned+": "+episode2+" left the source or no longer shares the files.")
	require.False(t, q.dst.Has(episode))
	require.Equal(t, contents(pack, showName), q.tree(q.dstDir))
}

func TestATransferThatWaitedFails(t *testing.T) {
	t.Run("when its torrent left the source", func(t *testing.T) {
		q := newQueuedRig(t)
		s := newShow(t, showName)
		q.seed(s)
		id := q.start(q.request(s))
		q.src.DeleteElsewhereKeepFiles(s.hash)

		record := q.ran(id)

		require.Equal(t, transfer.StateFailed, record.State)
		require.Equal(t, transfer.FailurePermanent, record.FailureClass)
		require.Equal(t, "The torrent changed on the source during the copy: it left the source.", record.FailureReason)
		require.False(t, q.store.IsClaimed(q.source.ID, mustParse(t, s.hash)))
	})

	t.Run("with the reason of a new plan that is refused", func(t *testing.T) {
		q := newQueuedRig(t)
		s := newShow(t, showName)
		q.seed(s)
		q.categoryAndTags(s.hash, "tv")
		req := q.request(s)
		req.Placement = fromSource
		id := q.start(req)
		q.categoryAndTags(s.hash, "tv/../..")
		before := q.readsOfQBittorrent()

		record := q.ran(id)

		require.Equal(t, transfer.StateFailed, record.State)
		require.Equal(t, transfer.FailurePermanent, record.FailureClass)
		require.Equal(t, `The category "tv/../.." of `+showName+` has a folder named . or .., which can lead out of the save folder of homelab.`, record.FailureReason)
		require.Contains(t, logOf(record), replanned+": the category of "+showName+" changed.")
		require.Equal(t, map[string]int{"total": 11, "sync/maindata": 4, "app/webapiVersion": 4, "torrents/files": 1}, q.since(before).target,
			"with no new torrent, qui plans the Transfer one time")
		require.Empty(t, q.tree(q.dstDir))
		require.True(t, q.src.Has(s.hash))
	})
}

func TestATransferThatRunsAgainAfterATemporaryFailureKeepsItsPlan(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	var once sync.Once
	r.disk.onWrite = func(string) {
		once.Do(func() { r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.Name = "Show.S01.REPACK.1080p-GRP" }) })
	}
	first := r.run(r.request(s))
	require.Equal(t, transfer.FailureTemporary, first.FailureClass, first.FailureReason)
	q := &queued{rig: r}
	q.moveOnSource(s.hash, "", "moved")

	_, err := r.svc.Retry(t.Context(), first.ID)
	require.NoError(t, err)
	r.svc.Wait()
	record := r.get(first.ID)

	require.Equal(t, transfer.StateFailed, record.State)
	require.Equal(t, "The torrent changed on the source during the copy: it moved.", record.FailureReason)
	require.NotContains(t, logOf(record), replanned)
}

func TestATransferWithNoStoredRequestPlansAgainAsItsRetryWould(t *testing.T) {
	q := newQueuedRig(t)
	s := newShow(t, showName)
	q.seed(s)
	id := q.start(q.request(s))
	_, err := q.db.ExecContext(t.Context(), `UPDATE torrent_transfers SET options_json = '{"after":"removeWithFiles"}' WHERE id = ?`, id)
	require.NoError(t, err)
	require.Nil(t, q.get(id).Options.Choices)
	q.moveOnSource(s.hash, "", "moved")

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Contains(t, logOf(record), replanned+": "+showName+" moved.")
	require.Equal(t, contents(s, showName), q.tree(q.dstDir))
}

type keptIndexes struct {
	*crossseed.Service
	kept atomic.Int32
}

func (k *keptIndexes) KeepDeleteMatchIndex() *crossseed.DeleteMatchFinder {
	k.kept.Add(1)
	return k.Service.KeepDeleteMatchIndex()
}

func TestAQueueOfTransfersKeepsOneCrossSeedIndex(t *testing.T) {
	r := newRig(t, func(c *transfer.Config) { c.PerSource = 2 })
	groups := &keptIndexes{Service: r.deps.Groups.(*crossseed.Service)}
	r.deps.Groups = groups
	r.restart()
	started := make(chan struct{})
	r.disk.onWrite = func(string) { <-started }
	ids := make([]int64, 0, 4)
	for _, hash := range r.seedItems(4) {
		id, err := r.svc.Start(t.Context(), transfer.Request{SourceInstanceID: r.source.ID, Hash: hash, TargetInstanceID: r.target.ID})
		require.NoError(t, err)
		ids = append(ids, id)
	}
	close(started)
	r.svc.Wait()

	for _, id := range ids {
		require.Equal(t, transfer.StateDone, r.get(id).State)
	}
	require.EqualValues(t, 1, groups.kept.Load())
}

func TestATransferThatWaitedExportsEachTorrentOnceWhenItRuns(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(q *queued, s show)
	}{
		{name: "the plan holds", change: func(*queued, show) {}},
		{name: "the plan changes", change: func(q *queued, s show) { q.moveOnSource(s.hash, "", "moved") }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q := newQueuedRig(t)
			s := newShow(t, showName)
			q.seed(s)
			id := q.start(q.request(s))
			tc.change(q, s)

			record := q.ran(id)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, 4, q.src.Calls("torrents/export"), "each of the two Transfers exports its torrent once at its start and once when it runs")
		})
	}
}

func TestARuleTransferThatWaitedLeavesItsOwnCrossSeedThatBecameAHardlinkedCopy(t *testing.T) {
	q := newQueuedRigOn(t, onDisk, onDisk)
	q.connect()
	s := newShow(t, showName)
	q.seed(s)
	data, crossSeed := crossSeedOf(t, s)
	q.src.Seed(data, q.srcPath())
	req := q.request(s)
	req.StartedBy, req.RuleID = transfer.StartedByRule, new(7)
	req.Options.ForcedWay = transfer.WayBitTorrent
	req.Options.After = transfer.AfterKeepSeeding
	id := q.start(req)
	require.ElementsMatch(t, []string{s.hash, crossSeed}, memberHashes(q.get(id)))
	links := filepath.Join(q.srcDir, "links", showName)
	require.NoError(t, os.MkdirAll(links, 0o755))
	for name := range s.files {
		require.NoError(t, os.Link(filepath.Join(q.srcDir, showName, name), filepath.Join(links, name)))
	}
	q.src.Edit(crossSeed, func(t *qbtstub.Torrent) { t.SavePath = q.srcPath("links") })

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{s.hash}, memberHashes(record))
	require.True(t, q.src.Has(crossSeed))
}

func TestATransferThatWaitedHoldsEachCrossSeedThatStaysByChoice(t *testing.T) {
	q := newQueuedRig(t)
	pack := newPack(t)
	q.seed(pack)
	before := q.seedEpisodeOf(pack, episode1)
	req := q.request(pack)
	req.LeaveCrossSeeds = true
	id := q.start(req)
	arrived := q.seedEpisodeOf(pack, episode2)
	claimed := func() bool {
		return q.store.IsClaimed(q.source.ID, mustParse(t, before)) && q.store.IsClaimed(q.source.ID, mustParse(t, arrived))
	}
	q.claimed.Store(&claimed)

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{pack.hash}, memberHashes(record))
	require.Equal(t, 2, strings.Count(logOf(record), `1 cross-seed stays on seedbox, because "Move its cross-seeds too" is off. It reads these files at the same path`))
	require.NotContains(t, logOf(record), replanned)
	require.True(t, q.held.Load(), "no other Transfer takes either cross-seed while this one runs")
	require.Equal(t, 4, q.src.Calls("torrents/export"), "each of the two Transfers exports its torrent once at its start and once when it runs")
	require.True(t, q.src.Has(before))
	require.True(t, q.src.Has(arrived))
}

func TestANewCrossSeedThatAnotherTransferTakesWhileQuiPlansStays(t *testing.T) {
	q := newQueuedRig(t)
	pack := newPack(t)
	q.seed(pack)
	id := q.start(q.request(pack))
	arrival := q.seedEpisodeOf(pack, episode2)
	exports := q.src.Calls("torrents/export")
	var once sync.Once
	q.dst.OnSync = func() {
		if q.src.Calls("torrents/export") == exports+2 {
			once.Do(func() { q.hold(arrival) })
		}
	}

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{pack.hash}, memberHashes(record))
	require.Contains(t, logOf(record), replanned+": the cross-seed "+episode2+" arrived.")
	require.Contains(t, logOf(record), "The new cross-seed "+episode2+" stays on seedbox. Another Transfer holds the torrent.")
	require.True(t, q.src.Has(arrival))
}

func TestALinkedCrossSeedThatArrivedWhileATransferWaitedFreesTheFilesOfTheTorrent(t *testing.T) {
	q := newQueuedRigOn(t, onDisk, overSFTP)
	s := newShow(t, showName)
	q.seed(s)
	req := q.request(s)
	req.LeaveCrossSeeds = true
	id := q.start(req)
	_, crossSeed := q.seedHardlinkedCrossSeed(s)

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Contains(t, logOf(record), `1 cross-seed stays on seedbox, because "Move its cross-seeds too" is off. It keeps its own files through hardlinks.`)
	require.Contains(t, logOf(record), "Removed the torrent and its files from seedbox.")
	require.True(t, q.src.Has(crossSeed))
	require.Equal(t, contents(s, "links/"+showName), q.tree(q.srcDir), "only the files of the cross-seed stay")
}

func TestATransferThatWaitedRunsAsPlannedWhenQuiCannotReadANewCrossSeed(t *testing.T) {
	q := newQueuedRig(t)
	pack := newPack(t)
	q.seed(pack)
	id := q.start(q.request(pack))
	arrival := q.seedEpisodeOf(pack, episode2)
	q.src.Edit(arrival, func(t *qbtstub.Torrent) { t.NoFileList = true })

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{pack.hash}, memberHashes(record))
	require.Contains(t, logOf(record), "qui could not check the cross-seeds on seedbox, so the Transfer keeps the torrents that it planned")
	require.NotContains(t, logOf(record), replanned)
	require.True(t, q.src.Has(arrival))
}

func TestATransferThatWaitedPlansAgainAfterAMoveWhenQuiCannotReadANewCrossSeed(t *testing.T) {
	q := newQueuedRig(t)
	pack := newPack(t)
	q.seed(pack)
	id := q.start(q.request(pack))
	q.moveOnSource(pack.hash, "", "moved")
	data, arrival := singleFileTorrent(t, episode2, pack.files[episode2])
	q.src.Seed(data, q.srcPath("moved/"+showName))
	q.src.Edit(arrival, func(t *qbtstub.Torrent) { t.NoFileList = true })

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{pack.hash}, memberHashes(record))
	require.Contains(t, logOf(record), replanned+": "+showName+" moved.")
	require.Equal(t, q.srcPath("moved"), record.Members[0].SourceSavePath)
	require.True(t, q.src.Has(arrival))
	require.False(t, q.src.Has(pack.hash))
}
