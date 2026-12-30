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

	var f *modeFixture
	backend := &cancelBlockingBackend{Backend: newTestBackend(), started: make(chan struct{}), resume: make(chan struct{})}
	f = newModeFixture(t, "orphanscan-cancel-confirmed-deletion", models.FilesystemModeRemote, func(*models.Instance) fsops.Backend {
		backend.Backend = countingBackend{Backend: newTestBackend(), removes: f.removes}
		return backend
	})
	f.setTier(models.SSHTierExec)
	run := f.scan(t, "manual")
	require.Equal(t, "preview_ready", string(run.Status), "run error: %s", run.ErrorMessage)

	require.NoError(t, f.svc.ConfirmDeletion(t.Context(), 1, run.ID))
	<-backend.started
	require.Equal(t, "deleting", string(f.run(t, run.ID).Status))

	require.ErrorIs(t, f.svc.CancelRun(t.Context(), run.ID), ErrCannotCancelDuringDeletion)
	require.Equal(t, "deleting", string(f.run(t, run.ID).Status))

	close(backend.resume)
	f.requireCompleted(t)
	require.Equal(t, "completed", string(f.run(t, run.ID).Status))
	require.NoFileExists(t, f.orphan)
}

func TestCancelRun_DuringAutoCleanupDeletionReturnsConflict(t *testing.T) {
	t.Parallel()

	backend := &cancelBlockingBackend{Backend: newTestBackend(), started: make(chan struct{}), resume: make(chan struct{})}
	f := newModeFixture(t, "orphanscan-cancel-autocleanup-deletion", models.FilesystemModeRemote, func(*models.Instance) fsops.Backend {
		return backend
	})
	f.setTier(models.SSHTierExec)

	_, err := f.svc.TriggerScan(t.Context(), 1, "scheduled")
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

	require.ErrorIs(t, f.svc.CancelRun(t.Context(), 1), ErrCannotCancelDuringDeletion)
	require.Equal(t, "deleting", string(f.run(t, 1).Status))

	close(backend.resume)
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
	f.svc.beforePreviewReady = func() {
		close(blocked)
		<-release
	}

	_, err := f.svc.TriggerScan(t.Context(), 1, "scheduled")
	require.NoError(t, err)
	<-blocked
	require.NoError(t, f.svc.CancelRun(t.Context(), 1))
	close(release)

	require.Eventually(t, func() bool {
		run, err := f.store.GetRun(t.Context(), 1)
		return err == nil && run != nil && run.Status == "canceled"
	}, 5*time.Second, 10*time.Millisecond)
	f.requireNothingDeleted(t)
}
