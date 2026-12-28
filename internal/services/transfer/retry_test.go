// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

type holdFirstRetryWrite struct {
	dbinterface.Querier
	first   *atomic.Bool
	held    chan struct{}
	release chan struct{}
}

func (h holdFirstRetryWrite) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if strings.Contains(query, "retry_at") && h.first.CompareAndSwap(true, false) {
		close(h.held)
		<-h.release
	}
	return h.Querier.ExecContext(ctx, query, args...)
}

func TestRetryRunsATemporaryFailureNow(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.dst.Reject = http.StatusInternalServerError
	failed := r.run(r.request(s))
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	r.dst.Reject = 0
	hold := newHoldAt(r.db, "added")
	var first atomic.Bool
	late := holdFirstRetryWrite{Querier: hold, first: &first, held: make(chan struct{}), release: make(chan struct{})}
	r.restartOn(late)

	first.Store(true)
	retried := make(chan error, 1)
	go func() {
		_, err := r.svc.Retry(t.Context(), failed.ID)
		retried <- err
	}()
	<-late.held
	id, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	require.Equal(t, failed.ID, id, "the same Transfer runs again")
	<-hold.held
	close(late.release)
	require.NoError(t, <-retried)

	steps := r.get(failed.ID).Steps
	require.Equal(t, "added", steps[len(steps)-1].Name, "the late Retry keeps the steps of the run")
	close(hold.release)
	r.svc.Wait()
	record := r.get(id)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.True(t, r.dst.Has(s.hash))
	require.False(t, r.src.Has(s.hash))
}

func TestTransferFailsWhenTheTargetDoesNotListTheAdd(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.dst.ListAfterSyncs = 1000

	record := r.run(r.request(s))

	require.Equal(t, transfer.StateFailed, record.State)
	require.Equal(t, transfer.FailureTemporary, record.FailureClass)
	require.Equal(t, "homelab did not take the torrent: qBittorrent does not list the torrent", record.FailureReason)
	require.Zero(t, r.dst.Writes("torrents/recheck"))
	require.True(t, r.src.Has(s.hash))
}

func TestRetryStartsAFailedExportAgain(t *testing.T) {
	r := newRig(t, exportPolls)
	s := newShow(t, showName)
	r.seed(s)
	write(t, filepath.Join(r.dstDir, showName), map[string][]byte{"Show.S01E01.mkv": s.files["Show.S01E01.mkv"]})
	failed, res := r.export(r.exportRequest(s))
	require.NotEmpty(t, res.Failure)
	write(t, filepath.Join(r.dstDir, showName), s.files)
	require.False(t, r.seeding(r.target.ID, s.hash))

	id, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	require.NotEqual(t, failed.ID, id)
	record := r.get(id)
	require.Equal(t, transfer.KindExport, record.Kind)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, 7, *record.RuleID)
	require.True(t, r.seeding(r.target.ID, s.hash))
}

func TestCancelEndsAnExportRun(t *testing.T) {
	r := newRig(t, exportPolls)
	hold := newHoldAt(r.db, "add")
	r.restartOn(hold)
	s := newShow(t, showName)
	r.seed(s)
	write(t, filepath.Join(r.dstDir, showName), s.files)

	id, done, err := r.svc.Export(t.Context(), r.exportRequest(s))
	require.NoError(t, err)
	<-hold.held
	require.False(t, r.dst.Has(s.hash))
	require.NoError(t, r.svc.Cancel(t.Context(), id))
	res, ok := <-done
	r.svc.Wait()

	require.True(t, ok, "the rule gets a result")
	require.Equal(t, "Cancelled.", res.Failure)
	record := r.get(id)
	require.Equal(t, transfer.StateCancelled, record.State)
	require.False(t, record.FinishedAt.IsZero())
	require.False(t, r.dst.Has(s.hash))
	require.Equal(t, contents(s, showName), tree(t, r.dstDir), "the files stay on the target")
	require.True(t, r.src.Has(s.hash))
}

type stopWrites struct {
	dbinterface.Querier
	stopped *atomic.Bool
}

func (s stopWrites) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if s.stopped.Load() {
		return nil, errors.New("qui stopped")
	}
	return s.Querier.ExecContext(ctx, query, args...)
}

func (s stopWrites) BeginTx(ctx context.Context, opts *sql.TxOptions) (dbinterface.TxQuerier, error) {
	if s.stopped.Load() {
		return nil, errors.New("qui stopped")
	}
	return s.Querier.BeginTx(ctx, opts)
}

func TestCancelTakesTheTorrentOfAnExportRunOffTheTarget(t *testing.T) {
	r := newRig(t, func(c *transfer.Config) { c.ExportPolls, c.ExportPollInterval = 2, time.Hour })
	var stopped atomic.Bool
	r.restartOn(stopWrites{Querier: r.db, stopped: &stopped})
	s := newShow(t, showName)
	r.seed(s)
	write(t, filepath.Join(r.dstDir, showName), s.files)
	r.dst.ListAfterSyncs = 1
	added, polled := false, make(chan struct{})
	r.dst.OnAdd = func(string) { added = true }
	r.dst.OnSync = func() {
		if added {
			added = false
			close(polled)
		}
	}
	r.dst.SetOnWrite(func(endpoint string) {
		if endpoint == "torrents/delete" {
			stopped.Store(true)
		}
	})

	id, done, err := r.svc.Export(t.Context(), r.exportRequest(s))
	require.NoError(t, err)
	<-polled
	require.True(t, r.dst.Has(s.hash))
	require.NoError(t, r.svc.Cancel(t.Context(), id))
	res, ok := <-done
	require.True(t, ok, "the rule gets a result")
	require.Equal(t, "Cancelled.", res.Failure)
	require.True(t, stopped.Load(), "the cancel took the torrent off the target")
	r.restart()
	r.svc.Wait()

	record := r.get(id)
	require.Equal(t, transfer.StateCancelled, record.State, record.FailureReason)
	require.False(t, record.FinishedAt.IsZero())
	require.False(t, r.dst.Has(s.hash))
	require.Equal(t, 1, r.dst.Writes("torrents/add"), "the restart adds nothing")
	require.Equal(t, contents(s, showName), tree(t, r.dstDir), "the files stay on the target")
	require.True(t, r.src.Has(s.hash))
}

type pauseRead struct {
	dbinterface.Querier
	armed   *atomic.Bool
	held    chan struct{}
	release chan struct{}
}

func (p pauseRead) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	if strings.Contains(query, "FROM torrent_transfer_members") && p.armed.CompareAndSwap(true, false) {
		close(p.held)
		<-p.release
	}
	return p.Querier.QueryContext(ctx, query, args...)
}

func TestCancelLeavesAnExportRunThatEndedMeanwhile(t *testing.T) {
	r := newRig(t, exportPolls)
	hold := newHoldAt(r.db, "added")
	var armed atomic.Bool
	pause := pauseRead{Querier: hold, armed: &armed, held: make(chan struct{}), release: make(chan struct{})}
	r.restartOn(pause)
	s := newShow(t, showName)
	r.seed(s)
	write(t, filepath.Join(r.dstDir, showName), s.files)

	id, done, err := r.svc.Export(t.Context(), r.exportRequest(s))
	require.NoError(t, err)
	<-hold.held
	armed.Store(true)
	cancelled := make(chan error, 1)
	go func() { cancelled <- r.svc.Cancel(t.Context(), id) }()
	<-pause.held
	close(hold.release)
	require.Empty(t, (<-done).Failure)
	r.svc.Wait()
	close(pause.release)

	require.ErrorIs(t, <-cancelled, transfer.ErrFinished)
	r.svc.Wait()
	require.Equal(t, transfer.StateDone, r.get(id).State)
	require.True(t, r.dst.Has(s.hash), "the torrent of the done run stays on the target")
}

func TestCancelLeavesATransferThatEndedMeanwhile(t *testing.T) {
	r := newRig(t)
	hold := newHoldAt(r.db, "added")
	var armed atomic.Bool
	pause := pauseRead{Querier: hold, armed: &armed, held: make(chan struct{}), release: make(chan struct{})}
	r.restartOn(pause)
	s := newShow(t, showName)
	r.seed(s)

	id, err := r.svc.Start(t.Context(), r.request(s))
	require.NoError(t, err)
	<-hold.held
	armed.Store(true)
	cancelled := make(chan error, 1)
	go func() { cancelled <- r.svc.Cancel(t.Context(), id) }()
	<-pause.held
	close(hold.release)
	r.svc.Wait()
	close(pause.release)

	require.ErrorIs(t, <-cancelled, transfer.ErrFinished)
	r.svc.Wait()
	require.Equal(t, transfer.StateDone, r.get(id).State)
	require.True(t, r.dst.Has(s.hash), "the torrent of the done Transfer stays on the target")
}

type holdCreate struct {
	dbinterface.Querier
	armed   *atomic.Bool
	held    chan struct{}
	release chan struct{}
}

func (h holdCreate) BeginTx(ctx context.Context, opts *sql.TxOptions) (dbinterface.TxQuerier, error) {
	tx, err := h.Querier.BeginTx(ctx, opts)
	if err != nil || !h.armed.CompareAndSwap(true, false) {
		return tx, err
	}
	return heldCommit{TxQuerier: tx, held: h.held, release: h.release}, nil
}

type heldCommit struct {
	dbinterface.TxQuerier
	held    chan struct{}
	release chan struct{}
}

func (c heldCommit) Commit() error {
	err := c.TxQuerier.Commit()
	close(c.held)
	<-c.release
	return err
}

type failTx struct {
	dbinterface.Querier
	failing *atomic.Bool
}

func (f failTx) BeginTx(ctx context.Context, opts *sql.TxOptions) (dbinterface.TxQuerier, error) {
	if f.failing.Load() {
		return nil, errors.New("database is locked")
	}
	return f.Querier.BeginTx(ctx, opts)
}

func TestCancelAtTheStartOfATransferReleasesItsTorrent(t *testing.T) {
	r := newRig(t)
	var armed atomic.Bool
	hold := holdCreate{Querier: r.db, armed: &armed, held: make(chan struct{}), release: make(chan struct{})}
	release := sync.OnceFunc(func() { close(hold.release) })
	r.restartOn(wakeAtCommit{Querier: hold, wake: release})
	t.Cleanup(release)
	r.sync.SetHolds(r.store)
	s := newShow(t, showName)
	r.seed(s)

	armed.Store(true)
	started := make(chan error, 1)
	go func() {
		_, err := r.svc.Start(t.Context(), r.request(s))
		started <- err
	}()
	select {
	case <-hold.held:
	case err := <-started:
		t.Fatalf("Start returned before the insert committed: %v", err)
	}
	ids, err := r.store.IDs(t.Context(), transfer.FilterWaiting)
	require.NoError(t, err)
	require.Len(t, ids, 1)
	require.NoError(t, r.svc.Cancel(t.Context(), ids[0]))
	require.NoError(t, <-started)
	r.svc.Wait()

	record := r.get(ids[0])
	require.Equal(t, transfer.StateCancelled, record.State)
	require.False(t, record.FinishedAt.IsZero())
	require.NoError(t, r.sync.DeleteTorrents(t.Context(), r.source.ID, []string{s.hash}, true, qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
	require.False(t, r.src.Has(s.hash))
}

func TestCancelBeforeAnExportRunStartsKeepsItCancelled(t *testing.T) {
	for _, tc := range []struct {
		name        string
		finishFails bool
	}{
		{name: "the cancel records the end"},
		{name: "the record of the end fails", finishFails: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t, exportPolls)
			var armed, failing atomic.Bool
			hold := holdCreate{Querier: r.db, armed: &armed, held: make(chan struct{}), release: make(chan struct{})}
			r.restartOn(failTx{Querier: hold, failing: &failing})
			s := newShow(t, showName)
			r.seed(s)
			write(t, filepath.Join(r.dstDir, showName), s.files)

			armed.Store(true)
			type started struct {
				done <-chan transfer.ExportResult
				err  error
			}
			export := make(chan started, 1)
			go func() {
				_, done, err := r.svc.Export(t.Context(), r.exportRequest(s))
				export <- started{done, err}
			}()
			<-hold.held
			ids, err := r.store.Unfinished(t.Context())
			require.NoError(t, err)
			require.Len(t, ids, 1)
			failing.Store(tc.finishFails)
			require.NoError(t, r.svc.Cancel(t.Context(), ids[0]))
			r.svc.Wait()
			failing.Store(false)
			require.Equal(t, tc.finishFails, r.get(ids[0]).FinishedAt.IsZero())
			close(hold.release)
			run := <-export
			require.NoError(t, run.err)
			<-run.done
			r.svc.Wait()

			record := r.get(ids[0])
			require.Equal(t, transfer.StateCancelled, record.State)
			require.False(t, record.FinishedAt.IsZero())
			require.False(t, r.dst.Has(s.hash), "the cancelled run adds nothing")
		})
	}
}

func TestCancelLeavesAnExportRunThatRecordsItsEnd(t *testing.T) {
	r := newRig(t, exportPolls)
	hold := newHoldAt(r.db, "done")
	r.restartOn(hold)
	s := newShow(t, showName)
	r.seed(s)
	write(t, filepath.Join(r.dstDir, showName), s.files)

	id, done, err := r.svc.Export(t.Context(), r.exportRequest(s))
	require.NoError(t, err)
	<-hold.held
	err = r.svc.Cancel(t.Context(), id)
	close(hold.release)
	require.ErrorIs(t, err, transfer.ErrFinished)
	require.Empty(t, (<-done).Failure)
	r.svc.Wait()

	require.Equal(t, transfer.StateDone, r.get(id).State)
	require.True(t, r.dst.Has(s.hash), "the torrent of the done run stays on the target")
}

func TestRetryKeepsTheCategoryOfTheTarget(t *testing.T) {
	r := newRig(t)
	r.dst.AutoManagement = true
	cs := r.withCrossSeedInstance()
	cs.refuse = "no_match"
	s := newShow(t, showName)
	r.seed(s)
	crossSeed, crossSeedHash := crossSeedOf(t, s)
	r.src.Seed(crossSeed, r.srcPath())
	r.src.Edit(crossSeedHash, func(t *qbtstub.Torrent) { t.AddedOn = 100 })
	r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.AddedOn = 200 })
	req := r.request(s)
	req.Placement.Category = transfer.Given("tv")
	req.Options = transfer.Options{After: transfer.AfterKeepSeeding, LeaveStopped: true}
	failed := r.run(req)
	require.NoError(t, r.svc.Cancel(t.Context(), failed.ID))
	r.svc.Wait()
	require.Equal(t, transfer.StateCancelled, r.get(failed.ID).State)
	cs.refuse = ""

	id, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	require.NotEqual(t, failed.ID, id)
	record := r.get(id)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, transfer.StartedByUser, record.StartedBy)
	require.Equal(t, transfer.AfterKeepSeeding, record.Options.After)
	require.True(t, record.Options.LeaveStopped)
	require.Equal(t, "tv", r.dst.LastParams("torrents/add").Get("category"))
	r.dst.Edit(crossSeedHash, func(landed *qbtstub.Torrent) {
		require.True(t, landed.AutoTMM, "the target manages the torrent as before the retry")
	})
	require.True(t, r.src.Has(s.hash), "the source keeps seeding")
	require.Equal(t, transfer.StateCancelled, r.get(failed.ID).State, "the cancelled row stays")
}

func TestRetryUsesTheFolderOfTheCategoryAgain(t *testing.T) {
	for _, tc := range []struct {
		name      string
		automatic bool
	}{
		{name: "the target adds on manual management"},
		{name: "the target adds on automatic management", automatic: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			r.dst.AutoManagement = tc.automatic
			r.dst.AddCategory("archive", filepath.Join(r.dstDir, "full"))
			pack := newPack(t)
			r.seed(pack)
			episode, episodeHash := singleFileTorrent(t, episode2, pack.files[episode2])
			r.src.Seed(episode, r.srcPath(showName))
			r.dst.Reject = http.StatusInternalServerError
			failed := r.run(transfer.Request{
				SourceInstanceID: r.source.ID, Hash: episodeHash, TargetInstanceID: r.target.ID,
				Placement: transfer.PlacementRequest{Category: transfer.Given("archive")},
			})
			require.NoError(t, r.svc.Cancel(t.Context(), failed.ID))
			r.svc.Wait()
			require.Equal(t, transfer.StateCancelled, r.get(failed.ID).State)
			r.dst.Reject = 0
			r.dst.AddCategory("archive", filepath.Join(r.dstDir, "roomy"))

			id, err := r.svc.Retry(t.Context(), failed.ID)
			require.NoError(t, err)
			r.svc.Wait()

			record := r.get(id)
			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, contents(pack, path.Join("roomy", showName)), tree(t, r.dstDir))
		})
	}
}

func TestRetryStartsFromTheRequestOfTheFirstStart(t *testing.T) {
	r := newRig(t)
	r.dst.AddCategory("tv", filepath.Join(r.dstDir, "tv"))
	s := newShow(t, showName)
	r.seed(s)
	r.dst.Reject = http.StatusInternalServerError
	req := r.request(s)
	req.Placement = transfer.PlacementRequest{Category: transfer.Given("tv"), Tags: []string{"moved", "handover"}}
	failed := r.run(req)
	require.NoError(t, r.svc.Cancel(t.Context(), failed.ID))
	r.svc.Wait()
	require.Equal(t, transfer.StateCancelled, r.get(failed.ID).State)
	r.dst.Reject = 0
	_, err := r.db.ExecContext(t.Context(), `UPDATE torrent_transfer_members SET placement_json = REPLACE(placement_json, ?, ?)`,
		`"category":"tv"`, `"category":"film"`)
	require.NoError(t, err)
	r.restart()
	kept := r.get(failed.ID).Options.Choices
	require.Equal(t, &transfer.Choices{Placement: req.Placement}, kept, "the record keeps the request across a restart")

	id, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	record := r.get(id)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, kept, record.Options.Choices, "the second start reads the request of the first")
	params := r.dst.LastParams("torrents/add")
	require.Equal(t, "tv", params.Get("category"), "Retry asks for the category of the request, not the one a torrent got")
	require.Equal(t, "moved,handover", params.Get("tags"))
	require.Equal(t, contents(s, path.Join("tv", showName)), tree(t, r.dstDir))
}

func TestRetryRebuildsTheRequestOfARecordWithoutOne(t *testing.T) {
	for _, tc := range []struct {
		name   string
		start  func(r *rig, s show) (placement transfer.PlacementRequest, heal func())
		folder string
	}{
		{
			name: "a save path that the user gave",
			start: func(r *rig, _ show) (transfer.PlacementRequest, func()) {
				r.dst.Reject = http.StatusInternalServerError
				return transfer.PlacementRequest{SavePath: transfer.Given(filepath.Join(r.dstDir, "library")), Category: transfer.Given("tv"), Tags: []string{"moved"}},
					func() { r.dst.Reject = 0 }
			},
			folder: "library",
		},
		{
			name: "the folder of the category",
			start: func(r *rig, _ show) (transfer.PlacementRequest, func()) {
				r.dst.AddCategory("tv", filepath.Join(r.dstDir, "tv"))
				r.dst.Reject = http.StatusInternalServerError
				return transfer.PlacementRequest{Category: transfer.Given("tv"), Tags: []string{"moved"}}, func() { r.dst.Reject = 0 }
			},
			folder: "tv",
		},
		{
			name: "a torrent that lands on the Cross-seed instance",
			start: func(r *rig, s show) (transfer.PlacementRequest, func()) {
				r.dst.AutoManagement = true
				cs := r.withCrossSeedInstance()
				cs.refuse = "no_match"
				crossSeed, crossSeedHash := crossSeedOf(t, s)
				r.src.Seed(crossSeed, r.srcPath())
				r.src.Edit(crossSeedHash, func(t *qbtstub.Torrent) { t.AddedOn = 100 })
				r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.AddedOn = 200 })
				return transfer.PlacementRequest{Category: transfer.Given("tv"), Tags: []string{"moved"}}, func() { cs.refuse = "" }
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			req := r.request(s)
			var heal func()
			req.Placement, heal = tc.start(r, s)
			failed := r.run(req)
			require.NoError(t, r.svc.Cancel(t.Context(), failed.ID))
			r.svc.Wait()
			require.Equal(t, transfer.StateCancelled, r.get(failed.ID).State)
			heal()
			_, err := r.db.ExecContext(t.Context(), `UPDATE torrent_transfers SET options_json = ? WHERE id = ?`,
				`{"after":"removeWithFiles","leaveStopped":false,"forcedWay":"","paused":false,"skipChecking":null}`, failed.ID)
			require.NoError(t, err)
			r.restart()
			require.Nil(t, r.get(failed.ID).Options.Choices, "a record from before the kept request")

			id, err := r.svc.Retry(t.Context(), failed.ID)
			require.NoError(t, err)
			r.svc.Wait()

			record := r.get(id)
			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, &transfer.Choices{Placement: req.Placement}, record.Options.Choices, "Retry rebuilds the request from the torrents")
			params := r.dst.LastParams("torrents/add")
			require.Equal(t, "tv", params.Get("category"))
			require.Equal(t, "moved", params.Get("tags"))
			if tc.folder != "" {
				require.Equal(t, contents(s, path.Join(tc.folder, showName)), tree(t, r.dstDir))
			}
		})
	}
}
