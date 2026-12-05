// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestTheListFiltersTheTransfersByChipPostgresIntegration(t *testing.T) {
	t.Parallel()

	engines(t, func(t *testing.T, db *database.DB) {
		store := open(t, db)
		ctx := t.Context()
		add := func(record *transfer.Record, state transfer.State) int64 {
			t.Helper()
			require.NoError(t, store.Create(ctx, record))
			record.State = state
			require.NoError(t, store.Save(ctx, record))
			return record.ID
		}
		finish := func(id int64, state transfer.State) {
			t.Helper()
			require.NoError(t, store.Finish(ctx, id, state))
		}

		first := group("aaaa", "bbbb", "cccc")
		first.Size = 8 << 30
		copying := add(first, transfer.StateCopying)
		waiting := add(group("dddd"), transfer.StateWaiting)
		retry := group("eeee")
		retry.RetryAt = time.Date(2026, 11, 16, 13, 0, 0, 0, time.UTC)
		retry.FailureClass, retry.FailureReason = transfer.FailureTemporary, "The source went offline."
		retry.Way = transfer.WayBitTorrent
		retry.Log = []transfer.LogLine{
			{Message: "Passing 1.0 GiB by a Transfer torrent from seedbox to homelab."},
			{Message: "seedbox uses TCP and μTP.", Hint: &transfer.Hint{Kind: transfer.HintTCPAndUTP, InstanceID: source}},
		}
		retrying := add(retry, transfer.StateFailed)
		done := add(group("ffff"), transfer.StateDone)
		finish(done, transfer.StateDone)
		cancelled := add(group("gggg"), transfer.StateCancelled)
		finish(cancelled, transfer.StateCancelled)
		failed := group("hhhh")
		failed.FailureClass, failed.FailureReason = transfer.FailurePermanent, "A file on the target does not match."
		permanent := add(failed, transfer.StateFailed)
		finish(permanent, transfer.StateFailed)
		export := group("iiii")
		export.Kind = transfer.KindExport
		exporting := add(export, transfer.StateFinishing)

		ids := func(rows []transfer.Row) []int64 {
			out := make([]int64, len(rows))
			for i, row := range rows {
				out[i] = row.ID
			}
			return out
		}
		for _, tc := range []struct {
			filter transfer.Filter
			want   []int64
		}{
			{transfer.FilterAll, []int64{exporting, permanent, cancelled, done, retrying, waiting, copying}},
			{transfer.FilterActive, []int64{exporting, copying}},
		} {
			list, err := store.List(ctx, tc.filter, 100, 0)
			require.NoError(t, err)
			require.Equal(t, tc.want, ids(list.Rows), "chip %q", tc.filter)
			require.Equal(t, transfer.Counts{Active: 2, Waiting: 1, Finished: 2, Failed: 2}, list.Counts, "chip %q", tc.filter)
		}

		list, err := store.List(ctx, transfer.FilterAll, 2, 0)
		require.NoError(t, err)
		require.Equal(t, []int64{exporting, permanent}, ids(list.Rows), "the newest rows up to the limit")
		require.Equal(t, 7, list.Counts.Active+list.Counts.Waiting+list.Counts.Finished+list.Counts.Failed, "the counts ignore the limit")

		list, err = store.List(ctx, transfer.FilterAll, 2, 2)
		require.NoError(t, err)
		require.Equal(t, []int64{cancelled, done}, ids(list.Rows), "the second page starts after the first")
		require.Equal(t, 7, list.Counts.Active+list.Counts.Waiting+list.Counts.Finished+list.Counts.Failed, "the counts ignore the page")

		list, err = store.List(ctx, transfer.FilterActive, 2, 1)
		require.NoError(t, err)
		require.Equal(t, []int64{copying}, ids(list.Rows), "a page of a chip skips rows of that chip only")

		list, err = store.List(ctx, transfer.FilterAll, 100, 0)
		require.NoError(t, err)
		byID := map[int64]transfer.Row{}
		for _, row := range list.Rows {
			byID[row.ID] = row
		}
		group := byID[copying]
		require.Equal(t, hashOf("aaaa").String(), group.Hash)
		require.Equal(t, "Name aaaa", group.Name, "a row names the torrent of the request")
		require.Equal(t, 3, group.Torrents)
		require.Equal(t, int64(8<<30), group.Size, "a row has the size of the torrent of the request")
		require.Equal(t, transfer.KindExport, byID[exporting].Kind)
		require.True(t, byID[retrying].RetryAt.Equal(retry.RetryAt))
		require.Equal(t, "The source went offline.", byID[retrying].FailureReason)
		require.Equal(t, transfer.WayBitTorrent, byID[retrying].Way)
		require.Equal(t, []transfer.Hint{{Kind: transfer.HintTCPAndUTP, InstanceID: source}}, byID[retrying].Hints)
		require.Equal(t, transfer.FailurePermanent, byID[permanent].FailureClass)
		require.False(t, byID[permanent].FinishedAt.IsZero())
		require.True(t, byID[copying].FinishedAt.IsZero())
	})
}

func TestTheListNamesTheStepATransferIsAtPostgresIntegration(t *testing.T) {
	t.Parallel()

	engines(t, func(t *testing.T, db *database.DB) {
		store := open(t, db)
		ctx := t.Context()
		add := func(hash string, state transfer.State, steps ...string) int64 {
			t.Helper()
			record := group(hash)
			require.NoError(t, store.Create(ctx, record))
			record.State = state
			record.Steps = nil
			for _, name := range steps {
				record.Steps = append(record.Steps, transfer.Step{Name: name, Detail: "Show.S01.1080p-GRP/episode.mkv"})
			}
			require.NoError(t, store.Save(ctx, record))
			return record.ID
		}
		finishing := add("aaaa", transfer.StateFinishing, "prepare", "add", "remove from source")
		named := add("bbbb", transfer.StateCopying, "prepare", "names")
		failed := add("cccc", transfer.StateFailed, "prepare", "copy the missing files", "failed")
		cleaned := add("ffff", transfer.StateFailed, "prepare", "place", "clean up", "remove the placed files", "failed")
		waiting := add("dddd", transfer.StateWaiting)
		done := add("eeee", transfer.StateDone, "prepare", "add", "clean up")
		require.NoError(t, store.Finish(ctx, done, transfer.StateDone))

		list, err := store.List(ctx, transfer.FilterAll, 100, 0)
		require.NoError(t, err)
		steps := map[int64]string{}
		for _, row := range list.Rows {
			steps[row.ID] = row.Step
		}
		require.Equal(t, map[int64]string{
			finishing: "remove from source",
			named:     "prepare",
			failed:    "copy the missing files",
			cleaned:   "place",
			waiting:   "",
			done:      "",
		}, steps)
	})
}

func TestAPermanentlyFailedTransferNamesTheStepItFailedAtNotItsCleanup(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	var once sync.Once
	r.disk.onWrite = func(string) {
		once.Do(func() {
			r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.SavePath = filepath.Join(r.srcDir, "moved") })
		})
	}

	record := r.run(r.request(s))

	require.Equal(t, transfer.StateFailed, record.State)
	require.Equal(t, transfer.FailurePermanent, record.FailureClass)
	trail := make([]string, 0, len(record.Steps))
	for _, step := range record.Steps {
		trail = append(trail, step.Name)
	}
	require.Equal(t, []string{"start", "prepare", "names", "clean up", "failed"}, trail)
	list, err := r.store.List(t.Context(), transfer.FilterFailed, 10, 0)
	require.NoError(t, err)
	require.Len(t, list.Rows, 1)
	require.Equal(t, "prepare", list.Rows[0].Step)
	require.Equal(t, "prepare", transfer.CurrentStep(record.State, record.Steps))
}
