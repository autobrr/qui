// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"bytes"
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/notifications"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestTransferResumesAfterACrash(t *testing.T) {
	const episode1, episode2 = "Show.S01E01.mkv", "Show.S01E02.mkv"
	for _, tc := range []struct {
		at            string
		unconfirmed   bool
		damage        bool
		headStart     bool
		group         bool
		killAtAdd     int
		killAtRemoval bool
		cancel        bool
		want          string
	}{
		{at: "before:prepare", want: "done"},
		{at: "after:prepare", want: "done"},
		{at: "write:3", want: "done"},
		{at: "after:place", want: "done"},
		{at: "after:add", want: "done"},
		{killAtAdd: 1, want: "ownership unknown"},
		{at: "after:added", want: "done"},
		{at: "after:after", want: "done"},
		{at: "after:remove from source", want: "done"},
		{killAtRemoval: true, want: "done"},
		{at: "after:done", want: "done"},
		{at: "after:check on the target", unconfirmed: true, want: "done"},
		{killAtAdd: 1, unconfirmed: true, want: "done"},
		{at: "after:check the files on the target", headStart: true, want: "done"},
		{killAtAdd: 1, headStart: true, want: "done"},
		{at: "after:copy the missing files", headStart: true, want: "done"},
		{at: "after:clean up", unconfirmed: true, damage: true, want: "cleaned up"},
		{at: "cancel answered", cancel: true, want: "cancelled"},
		{at: "after:clean up", cancel: true, want: "cancelled"},
		{at: "after:added", group: true, want: "done"},
		{killAtAdd: 3, group: true, want: "ownership unknown"},
	} {
		name := tc.at
		switch {
		case tc.killAtAdd > 0:
			name = "kill at add " + strconv.Itoa(tc.killAtAdd)
		case tc.killAtRemoval:
			name = "kill at the removal from the source"
		}
		if tc.unconfirmed {
			name += ", flushes unconfirmed"
		}
		if tc.headStart {
			name += ", head start"
		}
		if tc.group {
			name += ", group"
		}
		if tc.cancel {
			name += ", cancelled"
		}
		t.Run(name, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			members := []string{s.hash}
			if tc.group {
				members = append(members, r.seedEpisode(s))
			}
			srcLeft := map[string]string{}
			if tc.headStart {
				write(t, filepath.Join(r.dstDir, showName), map[string][]byte{episode1: s.files[episode1]})
				srcLeft[showName+"/"+episode1] = string(s.files[episode1])
			}
			plan := crash{DB: r.dbPath, Request: r.request(s), At: tc.at, Unconfirmed: tc.unconfirmed, Cancel: tc.cancel}
			if tc.damage {
				plan.Damage = map[string]int64{showName + "/" + episode2: 20}
			}

			child := newCrashChild()
			var added []string
			killed := ""
			r.dst.SetOnAdd(func(hash string) {
				added = append(added, hash)
				if len(added) == tc.killAtAdd {
					killed = hash
					child.kill(t)
				}
			})
			r.src.SetOnWrite(func(endpoint string) {
				if tc.killAtRemoval && endpoint == "torrents/delete" {
					child.kill(t)
				}
			})
			runCrashChild(t, plan, child, tc.killAtAdd > 0 || tc.killAtRemoval)

			notified := &events{}
			r.deps.Notifier = notified
			r.restart()
			r.svc.Wait()

			var id int64
			require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))
			record := r.get(id)
			require.False(t, record.FinishedAt.IsZero(), "the Transfer ended after the restart")
			require.False(t, r.store.IsClaimed(r.source.ID, mustParse(t, s.hash)))
			adds := map[string]int{}
			for _, hash := range added {
				if slices.Contains(members, hash) {
					adds[hash]++
				} else {
					require.False(t, r.dst.Has(hash), "qui removes each helper torrent")
				}
			}
			switch tc.want {
			case "done":
				require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
				for _, hash := range members {
					require.Equal(t, 1, adds[hash], "qui adds each torrent once")
					require.True(t, r.dst.Has(hash))
				}
				require.Equal(t, contents(s, showName), tree(t, r.dstDir))
				for _, hash := range members {
					require.False(t, r.src.Has(hash))
				}
				require.Equal(t, 1, r.src.Writes("torrents/delete"))
				require.Equal(t, srcLeft, tree(t, r.srcDir))
			case "ownership unknown":
				require.Equal(t, transfer.StateFailed, record.State)
				require.Contains(t, record.FailureReason, "Ownership unknown")
				for _, hash := range members {
					require.Equal(t, hash == killed, r.dst.Has(hash), "qui keeps the torrent that it may not have added, and removes the ones it added")
				}
				require.Equal(t, contents(s, showName), tree(t, r.dstDir))
			case "cleaned up":
				require.Equal(t, transfer.StateFailed, record.State)
				require.Contains(t, record.FailureReason, "The check on homelab failed")
				require.Equal(t, 1, countSteps(record, "clean up"))
				require.Empty(t, tree(t, r.dstDir))
				require.False(t, r.dst.Has(s.hash))
			case "cancelled":
				require.Equal(t, transfer.StateCancelled, record.State)
				require.Equal(t, 1, countSteps(record, "clean up"))
				require.Empty(t, tree(t, r.dstDir))
			}
			if tc.want != "done" {
				for _, hash := range members {
					require.True(t, r.src.Has(hash))
					require.False(t, r.src.Stopped(hash))
				}
				require.Equal(t, contents(s, showName), tree(t, r.srcDir))
			}

			switch tc.want {
			case "cancelled":
				require.Empty(t, notified.events, "a cancel sends no event")
			case "done":
				require.Len(t, notified.events, 1, "the restart sends the end of the Transfer once")
				require.Equal(t, notifications.EventTransferFinished, notified.events[0].Type)
			default:
				require.Len(t, notified.events, 1, "the restart sends the end of the Transfer once")
				require.Equal(t, notifications.EventTransferFailed, notified.events[0].Type)
			}

			src, dst, sends := sentWithoutResync(r.src), sentWithoutResync(r.dst), len(notified.events)
			r.restart()
			r.svc.Wait()
			require.Equal(t, src, sentWithoutResync(r.src))
			require.Equal(t, dst, sentWithoutResync(r.dst))
			require.Len(t, notified.events, sends)
		})
	}
}

func TestTransferKeepsTheSourceStoppedAfterARestart(t *testing.T) {
	for _, tc := range []struct {
		name          string
		at            string
		killAtStartOn bool
	}{
		{name: "after the After step", at: "after:after"},
		{name: "kill at the start on the target", killAtStartOn: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			req := r.request(s)
			req.Options.After = transfer.AfterKeepStopped
			child := newCrashChild()
			r.dst.SetOnWrite(func(endpoint string) {
				if tc.killAtStartOn && endpoint == "torrents/start" {
					child.kill(t)
				}
			})
			runCrashChild(t, crash{DB: r.dbPath, Request: req, At: tc.at}, child, tc.killAtStartOn)
			r.dst.SetOnWrite(nil)

			r.restart()
			r.svc.Wait()

			var id int64
			require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))
			record := r.get(id)
			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.True(t, r.src.Has(s.hash), "the source keeps the torrent")
			require.True(t, r.src.Stopped(s.hash), "the torrent stays stopped on the source")
			require.Zero(t, r.src.Writes("torrents/delete"))
			require.Equal(t, contents(s, showName), tree(t, r.srcDir))
			require.True(t, r.seeding(r.target.ID, s.hash), "the target seeds the torrent")
		})
	}
}

func TestTransferKeepsTheSourceForAnAfterChoiceThatItDoesNotKnow(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	runCrashChild(t, crash{DB: r.dbPath, Request: r.request(s), At: "after:prepare"}, newCrashChild(), false)
	_, err := r.db.ExecContext(t.Context(), `UPDATE torrent_transfers SET options_json = json_set(options_json, '$.after', 'later')`)
	require.NoError(t, err)

	r.restart()
	r.svc.Wait()

	var id int64
	require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))
	record := r.get(id)
	require.Equal(t, transfer.StateFailed, record.State)
	require.Equal(t, transfer.FailurePermanent, record.FailureClass, record.FailureReason)
	require.Contains(t, record.FailureReason, `does not know the choice "later"`)
	require.True(t, r.src.Has(s.hash), "the source keeps the torrent")
	require.False(t, r.src.Stopped(s.hash), "the source seeds on")
	require.Zero(t, r.src.Writes("torrents/delete"))
	require.Equal(t, contents(s, showName), tree(t, r.srcDir))
	require.False(t, r.dst.Has(s.hash), "qui removes the torrent that it added")
}

func TestTransferCleanupKeepsTheHeadStartWhenTheResumeFails(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	write(t, filepath.Join(r.dstDir, showName), map[string][]byte{episode1: s.files[episode1]})
	runCrashChild(t, crash{DB: r.dbPath, Request: r.request(s), At: "after:place"}, newCrashChild(), false)
	r.disk.failOpenRoots = 1

	r.restart()
	r.svc.Wait()

	var id int64
	require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))
	record := r.get(id)
	require.Equal(t, transfer.StateFailed, record.State)
	require.Contains(t, record.FailureReason, "qui cannot open the save path")
	require.Equal(t, map[string]string{showName + "/" + episode1: string(s.files[episode1])}, tree(t, r.dstDir),
		"the file that was on the target stays, and the files of qui go")
	require.Equal(t, contents(s, showName), tree(t, r.srcDir))
}

func TestTransferStopsAtARenameWhileQuiIsStopped(t *testing.T) {
	const first, second, spare = "Show.S01E05.mkv", "Show.S01E06.mkv", "Show.S01E07.mkv"
	swap := []string{first, spare, second, first, spare, second}
	for _, tc := range []struct {
		name   string
		at     string
		rename []string
	}{
		{name: "a swap before the files are in place", at: "before:place", rename: swap},
		{name: "a swap after the files are in place", at: "before:add", rename: swap},
		{name: "a rename before the files are in place", at: "before:place", rename: []string{first, spare}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			files := map[string][]byte{
				episode1: bytes.Repeat([]byte("one|"), 10),
				episode2: bytes.Repeat([]byte("two|"), 10),
			}
			data, hash := qbtstub.NewContentTorrent(t, showName, 16,
				qbtstub.ContentFile{Path: episode1, Data: files[episode1]},
				qbtstub.ContentFile{Path: episode2, Data: files[episode2]})
			s := show{data: data, hash: hash, files: files}
			r.seed(s)
			r.renameOnSource(s, episode1, first, episode2, second)
			runCrashChild(t, crash{DB: r.dbPath, Request: r.request(s), At: tc.at}, newCrashChild(), false)
			r.renameOnSource(s, tc.rename...)
			source := tree(t, r.srcDir)

			r.restart()
			r.svc.Wait()

			var id int64
			require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))
			record := r.get(id)
			require.Equal(t, transfer.StateFailed, record.State, record.FailureReason)
			require.Contains(t, record.FailureReason, "a file was renamed")
			require.Empty(t, tree(t, r.dstDir), "the cleanup removes the files of qui")
			require.False(t, r.dst.Has(s.hash))
			require.True(t, r.src.Has(s.hash))
			require.Equal(t, source, tree(t, r.srcDir))
		})
	}
}

func TestTransferCleanupUsesTheRecordedNames(t *testing.T) {
	const renamed = "Show.S01E05.mkv"
	for _, tc := range []struct {
		name string
		stop func(r *rig, s show) int64
		end  func(r *rig, id int64)
		want transfer.State
	}{
		{
			name: "a cancel while the Transfer waits for a retry",
			stop: func(r *rig, s show) int64 {
				r.dst.Reject = http.StatusInternalServerError
				record := r.run(r.request(s))
				require.Equal(t, transfer.FailureTemporary, record.FailureClass, record.FailureReason)
				r.dst.Reject = 0
				r.renameOnSource(s, episode1, renamed)
				return record.ID
			},
			end: func(r *rig, id int64) {
				require.NoError(t, r.svc.Cancel(t.Context(), id))
				r.svc.Wait()
			},
			want: transfer.StateCancelled,
		},
		{
			name: "a cleanup that a stop interrupted",
			stop: func(r *rig, s show) int64 {
				runCrashChild(t, crash{DB: r.dbPath, Request: r.request(s), At: "before:add"}, newCrashChild(), false)
				r.renameOnSource(s, episode1, renamed)
				runCrashChild(t, crash{DB: r.dbPath, Resume: true, At: "after:clean up"}, newCrashChild(), false)
				var id int64
				require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))
				return id
			},
			end: func(r *rig, _ int64) {
				r.restart()
				r.svc.Wait()
			},
			want: transfer.StateFailed,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			id := tc.stop(r, s)
			require.ElementsMatch(t, []string{showName + "/" + episode1, showName + "/" + episode2}, slices.Collect(maps.Keys(tree(t, r.dstDir))),
				"the files are in place on the target")
			theirs := map[string]string{showName + "/" + renamed: "theirs"}
			write(t, filepath.Join(r.dstDir, showName), map[string][]byte{renamed: []byte("theirs")})

			tc.end(r, id)

			record := r.get(id)
			require.Equal(t, tc.want, record.State, record.FailureReason)
			require.Equal(t, theirs, tree(t, r.dstDir), "the files of qui go, and the file at the new name stays")
		})
	}
}

func TestTransferKeepsTheSourceFilesAfterAChangeOnTheSource(t *testing.T) {
	const renamed = "Show.S01E05.mkv"
	theirs := bytes.Repeat([]byte("x"), 40)
	for _, change := range []struct {
		name   string
		change func(r *rig, s show)
		reason string
		moved  string
		file   string
	}{
		{name: "a rename", change: func(r *rig, s show) {
			r.renameOnSource(s, episode1, renamed)
		}, reason: "a file was renamed on seedbox", file: renamed},
		{name: "a move", change: func(r *rig, s show) {
			require.NoError(t, r.sync.SetLocation(t.Context(), r.source.ID, []string{s.hash}, filepath.Join(r.srcDir, "moved"), qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
		}, reason: "a torrent moved on seedbox", moved: "moved/", file: episode1},
	} {
		for _, when := range []struct {
			name string
			run  func(r *rig, s show, change func())
		}{
			{name: "a removal that resumes after a stop", run: func(r *rig, s show, change func()) {
				runCrashChild(t, crash{DB: r.dbPath, Request: r.request(s), At: "after:remove from source"}, newCrashChild(), false)
				change()
				r.restart()
				r.svc.Wait()
			}},
			{name: "a removal in the run of the copy", run: func(r *rig, s show, change func()) {
				r.dst.OnAdd = func(string) { change() }
				r.run(r.request(s))
			}},
		} {
			t.Run(change.name+", "+when.name, func(t *testing.T) {
				r := newRig(t)
				s := newShow(t, showName)
				r.seed(s)
				require.Len(t, s.files[episode1], len(theirs))

				when.run(r, s, func() {
					change.change(r, s)
					write(t, filepath.Join(r.srcDir, showName), map[string][]byte{episode1: theirs})
				})

				var id int64
				require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))
				record := r.get(id)
				require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
				require.False(t, r.src.Has(s.hash))
				require.Equal(t, map[string]string{
					showName + "/" + episode1:                   string(theirs),
					change.moved + showName + "/" + change.file: string(s.files[episode1]),
					change.moved + showName + "/" + episode2:    string(s.files[episode2]),
				}, tree(t, r.srcDir))
				require.Equal(t, contents(s, showName), tree(t, r.dstDir))
				require.Contains(t, logOf(record), "kept its files, because "+change.reason)
			})
		}
	}
}

func TestTransferCleanupKeepsAFileInTheWayAfterACrash(t *testing.T) {
	for _, tc := range []struct {
		name     string
		failSave string
	}{
		{name: "a crash before the end"},
		{name: "a crash after a failed record of the placed files", failSave: "remove the placed files"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			theirs := filepath.Join(r.dstDir, showName, episode2)
			plan := crash{DB: r.dbPath, Request: r.request(s), At: "before:failed", InTheWay: theirs, FailSave: tc.failSave}
			runCrashChild(t, plan, newCrashChild(), false)

			r.restart()
			r.svc.Wait()

			var id int64
			require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))
			record := r.get(id)
			require.Equal(t, transfer.StateFailed, record.State)
			require.Contains(t, record.FailureReason, "Conflict: a file is in the way on homelab")
			require.Equal(t, map[string]string{showName + "/" + episode2: "theirs"}, tree(t, r.dstDir),
				"the file in the way stays, and the files of qui go")
			require.Equal(t, contents(s, showName), tree(t, r.srcDir))
		})
	}
}

func countSteps(record *transfer.Record, name string) int {
	n := 0
	for _, step := range record.Steps {
		if step.Name == name {
			n++
		}
	}
	return n
}

func TestCancelledTransferKeepsFilesUsedByAnotherTransferAfterRestart(t *testing.T) {
	for _, step := range []string{"add", "done"} {
		t.Run(step, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			runCrashChild(t, crash{DB: r.dbPath, Request: r.request(s), At: "after:add"}, newCrashChild(), false)
			var id int64
			require.NoError(t, r.db.QueryRowContext(t.Context(), "SELECT id FROM torrent_transfers").Scan(&id))
			first := r.get(id)
			first.State = transfer.StateCancelled
			if step == "done" {
				first.Steps = append(first.Steps, transfer.Step{Name: "clean up"},
					transfer.Step{Name: "remove the placed files", Detail: `["` + showName + "/" + episode1 + `"]`})
			}
			require.NoError(t, r.store.Save(t.Context(), first))
			_, err := r.instances.SetActiveState(t.Context(), r.source.ID, false)
			require.NoError(t, err)

			other := r.newCrossSeeds("other source")
			data, hash := singleFileTorrent(t, episode1, s.files[episode1])
			write(t, other.dir, map[string][]byte{episode1: s.files[episode1]})
			other.stub.Seed(data, other.dir)
			cancelled := newHoldAt(r.db, "cancelled")
			adding := newHoldAt(cancelled, "add")
			release := sync.OnceFunc(func() { close(adding.release) })
			if step == "done" {
				release()
			}
			close(cancelled.release)
			r.restartOn(adding)
			t.Cleanup(release)
			req := transfer.Request{SourceInstanceID: other.inst.ID, TargetInstanceID: r.target.ID, Hash: hash}
			req.Placement.SavePath = transfer.Given(filepath.Join(r.dstDir, showName))
			second, err := r.svc.Start(t.Context(), req)
			require.NoError(t, err)
			if step == "add" {
				<-adding.held
			} else {
				r.svc.Wait()
				record := r.get(second)
				require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			}
			r.sync.StopSyncsAfterWrites()
			before := r.dst.Syncs()
			_, err = r.instances.SetActiveState(t.Context(), r.source.ID, true)
			require.NoError(t, err)
			r.svc.Wake()
			<-cancelled.held
			syncs := r.dst.Syncs() - before
			release()
			r.svc.Wait()
			require.Equal(t, 1, syncs, "cleanup reads the destination once for both file ownership and torrent membership")
			require.False(t, r.get(id).FinishedAt.IsZero())
			require.Equal(t, string(s.files[episode1]), tree(t, r.dstDir)[showName+"/"+episode1])
			require.Equal(t, transfer.StateDone, r.get(second).State)
			require.True(t, r.dst.Has(hash))
		})
	}
}
