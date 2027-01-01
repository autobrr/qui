// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
)

type cancelBlockingBackend struct {
	fsops.Backend
	once    sync.Once
	started chan struct{}
	resume  chan struct{}
}

func (b *cancelBlockingBackend) Remove(ctx context.Context, path string, opts fsops.RemoveOptions) error {
	b.once.Do(func() {
		close(b.started)
		<-b.resume
	})
	return b.Backend.Remove(ctx, path, opts)
}

func TestCancelRun_DuringDeletionReturnsConflict(t *testing.T) {
	t.Parallel()

	backend := &cancelBlockingBackend{Backend: newTestBackend(), started: make(chan struct{}), resume: make(chan struct{})}
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(backend.resume) }) }

	var f *modeFixture
	f = newModeFixture(t, "orphanscan-cancel-confirmed-deletion", models.FilesystemModeRemote, func(*models.Instance) fsops.Backend {
		backend.Backend = countingBackend{Backend: newTestBackend(), removes: f.removes}
		return backend
	})
	t.Cleanup(release)
	f.setTier(models.SSHTierExec)
	run := f.scan(t, "manual")
	require.Equal(t, "preview_ready", string(run.Status), "run error: %s", run.ErrorMessage)

	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, run.ID))
	<-backend.started
	require.Equal(t, "deleting", string(f.run(t, run.ID).Status))

	require.ErrorIs(t, f.svc.CancelRun(t.Context(), run.ID), ErrCannotCancelDuringDeletion)
	require.Equal(t, "deleting", string(f.run(t, run.ID).Status))

	release()
	f.requireCompleted(t)
	require.Equal(t, "completed", string(f.run(t, run.ID).Status))
	require.NoFileExists(t, f.orphan)
}

func TestCancelRun_DuringAutoCleanupDeletionReturnsConflict(t *testing.T) {
	t.Parallel()

	backend := &cancelBlockingBackend{Backend: newTestBackend(), started: make(chan struct{}), resume: make(chan struct{})}
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(backend.resume) }) }

	f := newModeFixture(t, "orphanscan-cancel-autocleanup-deletion", models.FilesystemModeRemote, func(*models.Instance) fsops.Backend {
		return backend
	})
	t.Cleanup(release)
	f.setTier(models.SSHTierExec)

	runID, err := f.svc.TriggerScan(t.Context(), 1, "scheduled")
	require.NoError(t, err)
	select {
	case <-backend.started:
	case <-time.After(10 * time.Second):
		t.Fatal("auto-cleanup deletion did not start")
	}
	require.Eventually(t, func() bool {
		run, err := f.store.GetRun(t.Context(), 1)
		return err == nil && run != nil && run.Status == "deleting"
	}, 5*time.Second, 10*time.Millisecond)
	// Wait for TriggerScan's scan cleanup to remove the scan cancel entry.
	// With a shared map this is where the deletion entry used to be lost.
	require.Eventually(t, func() bool {
		f.svc.cancelMu.Lock()
		defer f.svc.cancelMu.Unlock()
		_, ok := f.svc.cancelFuncs[runID]
		return !ok
	}, 5*time.Second, 10*time.Millisecond)

	require.ErrorIs(t, f.svc.CancelRun(t.Context(), 1), ErrCannotCancelDuringDeletion)
	require.Equal(t, "deleting", string(f.run(t, 1).Status))

	release()
	f.requireCompleted(t)
	require.Equal(t, "completed", string(f.run(t, 1).Status))
	require.NoFileExists(t, f.orphan)
}

func TestCancelRun_DuringPreviewRaceKeepsCanceled(t *testing.T) {
	t.Parallel()

	f := newModeFixture(t, "orphanscan-cancel-preview-race", models.FilesystemModeRemote, nil)
	f.setTier(models.SSHTierExec)
	blocked := make(chan struct{})
	release := make(chan struct{})
	var releaseOnce sync.Once
	unblock := func() { releaseOnce.Do(func() { close(release) }) }
	t.Cleanup(unblock)
	f.svc.beforePreviewReady = func() {
		close(blocked)
		<-release
	}

	runID, err := f.svc.TriggerScan(t.Context(), 1, "scheduled")
	require.NoError(t, err)
	<-blocked

	// Write the canceled state while the worker's context is still live,
	// then let the worker reach MarkRunPreviewReady.
	updated, err := f.store.CancelRunIfCancelable(t.Context(), runID)
	require.NoError(t, err)
	require.True(t, updated)
	unblock()
	f.svc.runs.Wait()

	require.Equal(t, "canceled", string(f.run(t, runID).Status))
	f.requireNothingDeleted(t)
}

func TestCancelRun_LosesRaceKeepsNewStatus(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		race    func(ctx context.Context, store *models.OrphanScanStore, runID int64) error
		status  string
		wantErr error
	}{
		{
			name: "deletion started",
			race: func(ctx context.Context, store *models.OrphanScanStore, runID int64) error {
				_, err := store.StartRunDeletion(ctx, runID)
				return err
			},
			status:  "deleting",
			wantErr: ErrCannotCancelDuringDeletion,
		},
		{
			name: "run failed",
			race: func(ctx context.Context, store *models.OrphanScanStore, runID int64) error {
				return store.UpdateRunFailed(ctx, runID, "scan failed")
			},
			status:  "failed",
			wantErr: ErrRunAlreadyFinished,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			f := newModeFixture(t, "orphanscan-cancel-loses-race", models.FilesystemModeLocal, nil)
			run := f.scan(t, "manual")
			require.Equal(t, "preview_ready", string(run.Status), "run error: %s", run.ErrorMessage)

			// CancelRun calls this after it reads the status and before it writes canceled.
			var raceErr error
			f.svc.cancelFuncs[run.ID] = func() { raceErr = tt.race(t.Context(), f.store, run.ID) }

			err := f.svc.CancelRun(t.Context(), run.ID)
			require.NoError(t, raceErr)
			require.ErrorIs(t, err, tt.wantErr)
			require.Equal(t, tt.status, string(f.run(t, run.ID).Status))
		})
	}
}

func TestExecuteScan_CanceledPendingRunStaysCanceled(t *testing.T) {
	t.Parallel()

	f := newModeFixture(t, "orphanscan-cancel-pending", models.FilesystemModeLocal, nil)
	runID, err := f.store.CreateRunIfNoActive(t.Context(), 1, "scheduled")
	require.NoError(t, err)
	require.NoError(t, f.svc.CancelRun(t.Context(), runID))

	f.svc.executeScan(t.Context(), 1, runID)
	f.svc.runs.Wait()

	require.Equal(t, "canceled", string(f.run(t, runID).Status))
	f.requireNothingDeleted(t)
}
