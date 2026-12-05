// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type restoreStep struct {
	call    string
	release chan struct{}
}

type steppedRestoreClient struct {
	stubBackupSyncManager
	steps          chan restoreStep
	failBulkDelete bool
}

func (c *steppedRestoreClient) pause(call string) {
	release := make(chan struct{})
	c.steps <- restoreStep{call: call, release: release}
	<-release
}

func (c *steppedRestoreClient) GetAllTorrentRefs(ctx context.Context, instanceID int) ([]*qbt.Torrent, error) {
	c.pause("live")
	return c.stubBackupSyncManager.GetAllTorrentRefs(ctx, instanceID)
}

func (c *steppedRestoreClient) AddTorrent(context.Context, int, []byte, map[string]string) (*qbt.TorrentAddResponse, error) {
	c.pause("add")
	return nil, nil
}

func (c *steppedRestoreClient) DeleteTorrents(_ context.Context, _ int, hashes []string, _ bool, _ qbittorrent.Actor) error {
	c.pause("delete")
	if c.failBulkDelete && len(hashes) > 1 {
		return errors.New("bulk delete refused")
	}
	return nil
}

func (c *steppedRestoreClient) SetCategory(context.Context, int, []string, string, qbittorrent.Actor) error {
	c.pause("update")
	return nil
}

func (c *steppedRestoreClient) SetTags(context.Context, int, []string, string) error { return nil }

func (c *steppedRestoreClient) ResumeWhenComplete(int, []string, qbittorrent.ResumeWhenCompleteOptions) {
}

func (c *steppedRestoreClient) CreateCategory(context.Context, int, string, string) error { return nil }

func (c *steppedRestoreClient) EditCategory(context.Context, int, string, string, qbittorrent.Actor) error {
	return nil
}

func (c *steppedRestoreClient) RemoveCategories(context.Context, int, []string, qbittorrent.Actor) error {
	return nil
}

func (c *steppedRestoreClient) CreateTags(context.Context, int, []string) error { return nil }

func (c *steppedRestoreClient) DeleteTags(context.Context, int, []string) error { return nil }

func newTracker(t *testing.T, svc *Service, instanceID int) *restoreTracker {
	t.Helper()
	tracker, err := svc.trackRestore(instanceID, 0)
	require.NoError(t, err)
	return tracker
}

type restoreProgressRig struct {
	svc        *Service
	store      *models.BackupStore
	client     *steppedRestoreClient
	dataDir    string
	instanceID int
}

func newRestoreProgressRig(t *testing.T, live ...string) *restoreProgressRig {
	t.Helper()
	db := setupTestBackupDB(t)
	dataDir := t.TempDir()
	client := &steppedRestoreClient{steps: make(chan restoreStep)}
	for _, hash := range live {
		client.torrents = append(client.torrents, qbt.Torrent{Hash: hash, Name: "Live.Show.S01-GRP"})
	}
	store := models.NewBackupStore(db)
	return &restoreProgressRig{
		svc:        NewService(store, client, Config{WorkerCount: 1, DataDir: dataDir}, nil),
		store:      store,
		client:     client,
		dataDir:    dataDir,
		instanceID: insertTestInstance(t, db, "restore-progress"),
	}
}

func (r *restoreProgressRig) backup(t *testing.T, hashes ...string) int64 {
	t.Helper()
	run := &models.BackupRun{InstanceID: r.instanceID, Kind: models.BackupRunKindManual, Status: models.BackupRunStatusSuccess,
		RequestedBy: "tester", RequestedAt: time.Unix(0, 0).UTC()}
	require.NoError(t, r.store.CreateRun(t.Context(), run))
	items := make([]models.BackupItem, 0, len(hashes))
	for _, hash := range hashes {
		blob := filepath.ToSlash(filepath.Join("backups", "torrents", hash[:2], hash+".torrent"))
		abs := filepath.Join(r.dataDir, filepath.FromSlash(blob))
		require.NoError(t, os.MkdirAll(filepath.Dir(abs), 0o755))
		require.NoError(t, os.WriteFile(abs, []byte("torrent-bytes"), 0o600))
		items = append(items, models.BackupItem{RunID: run.ID, TorrentHash: hash, Name: "Example.Show.S01-GRP", Category: new("tv"), TorrentBlobPath: &blob})
	}
	require.NoError(t, r.store.InsertItems(t.Context(), run.ID, items))
	return run.ID
}

func (r *restoreProgressRig) start(t *testing.T, runID int64, mode RestoreMode, opts RestoreOptions) <-chan error {
	t.Helper()
	done := make(chan error, 1)
	go func() {
		_, err := r.svc.ExecuteRestore(t.Context(), r.instanceID, runID, mode, opts)
		done <- err
	}()
	return done
}

func (r *restoreProgressRig) next(t *testing.T, call string) restoreStep {
	t.Helper()
	step := <-r.client.steps
	require.Equal(t, call, step.call)
	return step
}

func TestARestoreReportsItsStageAndTheTorrentStepsDone(t *testing.T) {
	first, second, kept, alsoKept, gone := strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("d", 40), strings.Repeat("e", 40), strings.Repeat("c", 40)
	rig := newRestoreProgressRig(t, kept, alsoKept, gone)
	runID := rig.backup(t, first, second, kept, alsoKept)

	done := rig.start(t, runID, RestoreModeComplete, RestoreOptions{})

	step := rig.next(t, "live")
	require.Equal(t, &RestoreProgress{RunID: runID, Stage: RestoreStagePlanning}, rig.svc.RestoreProgress(rig.instanceID))
	require.Nil(t, rig.svc.RestoreProgress(rig.instanceID+1))
	close(step.release)

	for i, call := range []string{"add", "add", "update", "update", "delete"} {
		step = rig.next(t, call)
		require.Equal(t, &RestoreProgress{RunID: runID, Stage: RestoreStageTorrents, Done: i, Total: 5}, rig.svc.RestoreProgress(rig.instanceID))
		close(step.release)
	}

	require.NoError(t, <-done)
	require.Nil(t, rig.svc.RestoreProgress(rig.instanceID))
}

func TestARestoreCountsEachTorrentThatItDeletesOneByOneAfterABulkDeleteFails(t *testing.T) {
	kept, first, second := strings.Repeat("d", 40), strings.Repeat("e", 40), strings.Repeat("f", 40)
	rig := newRestoreProgressRig(t, kept, first, second)
	rig.client.failBulkDelete = true
	runID := rig.backup(t, kept)

	done := rig.start(t, runID, RestoreModeComplete, RestoreOptions{})
	close(rig.next(t, "live").release)

	for _, want := range []struct {
		call string
		done int
	}{{"update", 0}, {"delete", 1}, {"delete", 1}, {"delete", 2}} {
		step := rig.next(t, want.call)
		require.Equal(t, &RestoreProgress{RunID: runID, Stage: RestoreStageTorrents, Done: want.done, Total: 3}, rig.svc.RestoreProgress(rig.instanceID))
		close(step.release)
	}

	require.NoError(t, <-done)
}

func TestAFailedRestoreLeavesNoProgress(t *testing.T) {
	rig := newRestoreProgressRig(t)
	runID := rig.backup(t, strings.Repeat("a", 40), strings.Repeat("b", 40))
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() {
		_, err := rig.svc.ExecuteRestore(ctx, rig.instanceID, runID, RestoreModeIncremental, RestoreOptions{})
		done <- err
	}()

	close(rig.next(t, "live").release)
	step := rig.next(t, "add")
	require.NotNil(t, rig.svc.RestoreProgress(rig.instanceID))
	cancel()
	close(step.release)

	require.ErrorIs(t, <-done, context.Canceled)
	require.Nil(t, rig.svc.RestoreProgress(rig.instanceID))
}

func TestADryRunRestoreReportsNoProgress(t *testing.T) {
	rig := newRestoreProgressRig(t)
	runID := rig.backup(t, strings.Repeat("a", 40))

	done := rig.start(t, runID, RestoreModeIncremental, RestoreOptions{DryRun: true})

	step := rig.next(t, "live")
	require.Nil(t, rig.svc.RestoreProgress(rig.instanceID))
	close(step.release)
	require.NoError(t, <-done)
}

func TestASecondRestoreOfTheSameInstanceIsRefusedWhileOneRuns(t *testing.T) {
	rig := newRestoreProgressRig(t)
	firstRun := rig.backup(t, strings.Repeat("a", 40))
	secondRun := rig.backup(t, strings.Repeat("b", 40))

	first := rig.start(t, firstRun, RestoreModeIncremental, RestoreOptions{})
	close(rig.next(t, "live").release)
	firstAdd := rig.next(t, "add")

	second := rig.start(t, secondRun, RestoreModeIncremental, RestoreOptions{})
	select {
	case err := <-second:
		require.ErrorIs(t, err, ErrRestoreRunning)
	case step := <-rig.client.steps:
		t.Fatalf("the second restore reached qBittorrent (%s) while the first ran", step.call)
	}
	require.Equal(t, &RestoreProgress{RunID: firstRun, Stage: RestoreStageTorrents, Total: 1}, rig.svc.RestoreProgress(rig.instanceID))

	close(firstAdd.release)
	require.NoError(t, <-first)
	require.Nil(t, rig.svc.RestoreProgress(rig.instanceID))

	again := rig.start(t, secondRun, RestoreModeIncremental, RestoreOptions{})
	close(rig.next(t, "live").release)
	close(rig.next(t, "add").release)
	require.NoError(t, <-again)
}

func TestADryRunOfAnInstanceRunsWhileARestoreOfItRuns(t *testing.T) {
	rig := newRestoreProgressRig(t)
	runID := rig.backup(t, strings.Repeat("a", 40))

	restore := rig.start(t, runID, RestoreModeIncremental, RestoreOptions{})
	close(rig.next(t, "live").release)
	add := rig.next(t, "add")

	dry := rig.start(t, runID, RestoreModeIncremental, RestoreOptions{DryRun: true})
	close(rig.next(t, "live").release)
	require.NoError(t, <-dry)
	require.Equal(t, &RestoreProgress{RunID: runID, Stage: RestoreStageTorrents, Total: 1}, rig.svc.RestoreProgress(rig.instanceID))

	close(add.release)
	require.NoError(t, <-restore)
}
