// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type retentionRig struct {
	store      *models.BackupStore
	svc        *Service
	dataDir    string
	instanceID int
	settings   *models.BackupSettings
}

func newRetentionRig(t *testing.T, db *database.DB, keepHourly int) *retentionRig {
	t.Helper()
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "retention", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	store := models.NewBackupStore(db)
	settings := models.DefaultBackupSettings(instance.ID)
	settings.KeepHourly = keepHourly
	require.NoError(t, store.UpsertSettings(t.Context(), settings))
	dataDir := t.TempDir()
	torrent := qbt.Torrent{Hash: strings.Repeat("a", 40), Name: "Show.S01E01-GRP", TotalSize: 123}
	reader := &stubBackupSyncManager{torrents: []qbt.Torrent{torrent}, exportData: []byte("d4:infod4:name1:aee")}
	svc := NewService(store, reader, Config{WorkerCount: 1, DataDir: dataDir}, nil)
	return &retentionRig{store: store, svc: svc, dataDir: dataDir, instanceID: instance.ID, settings: settings}
}

func (r *retentionRig) hourlyRun(t *testing.T, hour int, manifest, archive string) int64 {
	t.Helper()
	at := time.Unix(0, 0).UTC().Add(time.Duration(hour) * time.Hour)
	run := &models.BackupRun{InstanceID: r.instanceID, Kind: models.BackupRunKindHourly, Status: models.BackupRunStatusSuccess,
		RequestedBy: "tester", RequestedAt: at, ManifestPath: &manifest, ArchivePath: &archive}
	require.NoError(t, r.store.CreateRun(t.Context(), run))
	return run.ID
}

func (r *retentionRig) writeFile(t *testing.T, name string) string {
	t.Helper()
	file := filepath.Join(r.dataDir, "backups", name)
	require.NoError(t, os.MkdirAll(filepath.Dir(file), 0o755))
	require.NoError(t, os.WriteFile(file, []byte(name), 0o600))
	return file
}

func (r *retentionRig) requireRuns(t *testing.T, want ...int64) {
	t.Helper()
	runIDs, err := r.store.ListRunIDs(t.Context(), r.instanceID)
	require.NoError(t, err)
	require.ElementsMatch(t, want, runIDs)
}

func rejectChanges(t *testing.T, db *database.DB, event, table string) (allow func()) {
	t.Helper()
	exec := func(query string) {
		_, err := db.ExecContext(t.Context(), query)
		require.NoError(t, err)
	}
	if strings.Contains(t.Name(), "Postgres") {
		exec(`CREATE FUNCTION reject_change() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION USING MESSAGE = TG_NAME; END'`)
		exec(`CREATE TRIGGER disk_full BEFORE ` + event + ` ON ` + table + ` FOR EACH ROW EXECUTE FUNCTION reject_change()`)
		return func() { exec(`DROP TRIGGER disk_full ON ` + table) }
	}
	exec(`CREATE TRIGGER disk_full BEFORE ` + event + ` ON ` + table + ` BEGIN SELECT RAISE(ABORT, 'disk_full'); END`)
	return func() { exec(`DROP TRIGGER disk_full`) }
}

func TestRetentionKeepsManifestThatRetryWroteInTheSameSecondSQLite(t *testing.T) {
	t.Parallel()
	checkRetentionKeepsManifestThatRetryWroteInTheSameSecond(t, setupTestBackupDB(t))
}

func TestRetentionKeepsManifestThatRetryWroteInTheSameSecondPostgresIntegration(t *testing.T) {
	t.Parallel()
	checkRetentionKeepsManifestThatRetryWroteInTheSameSecond(t, testdb.NewMigratedPostgres(t, "backups-retention-retry"))
}

func checkRetentionKeepsManifestThatRetryWroteInTheSameSecond(t *testing.T, db *database.DB) {
	ctx := t.Context()
	rig := newRetentionRig(t, db, 2)
	now := time.Unix(1_700_000_000, 0).UTC()
	rig.svc.now = func() time.Time { return now }
	backUp := func() *models.BackupRun {
		queued, err := rig.svc.QueueRun(ctx, rig.instanceID, models.BackupRunKindHourly, "tester")
		require.NoError(t, err)
		rig.svc.handleJob(ctx, <-rig.svc.jobs)
		runs, err := rig.store.GetRuns(ctx, []int64{queued.ID})
		require.NoError(t, err)
		require.Len(t, runs, 1)
		return runs[0]
	}

	allowItems := rejectChanges(t, db, "INSERT", "instance_backup_items")
	failed := backUp()
	require.Equal(t, models.BackupRunStatusFailed, failed.Status)
	allowItems()
	retry := backUp()
	require.Equal(t, models.BackupRunStatusSuccess, retry.Status)
	require.Equal(t, *failed.ManifestPath, *retry.ManifestPath)

	rig.requireRuns(t, retry.ID)
	require.FileExists(t, rig.svc.ResolveBackupPath(*retry.ManifestPath))

	now = now.Add(time.Hour)
	require.Equal(t, models.BackupRunStatusSuccess, backUp().Status)
	now = now.Add(time.Hour)
	require.Equal(t, models.BackupRunStatusSuccess, backUp().Status)
	require.NoFileExists(t, rig.svc.ResolveBackupPath(*retry.ManifestPath), "the last run that used the manifest expired")
}

func TestRetentionKeepsFilesOfRemainingRunsSQLite(t *testing.T) {
	t.Parallel()
	checkRetentionKeepsFilesOfRemainingRuns(t, setupTestBackupDB(t))
}

func TestRetentionKeepsFilesOfRemainingRunsPostgresIntegration(t *testing.T) {
	t.Parallel()
	checkRetentionKeepsFilesOfRemainingRuns(t, testdb.NewMigratedPostgres(t, "backups-retention-shared"))
}

func checkRetentionKeepsFilesOfRemainingRuns(t *testing.T, db *database.DB) {
	rig := newRetentionRig(t, db, 1)
	other := newRetentionRig(t, db, 1)
	shared := rig.writeFile(t, "dir/shared.zip")
	usedByOther := rig.writeFile(t, "dir/other.json")
	own := rig.writeFile(t, "dir/own.json")
	expiredByTwo := rig.writeFile(t, "dir/expired.zip")

	rig.hourlyRun(t, 1, "backups/dir/own.json", "backups/dir/shared.zip")
	rig.hourlyRun(t, 2, "backups/dir/other.json", "backups/dir/expired.zip")
	rig.hourlyRun(t, 3, "dir/expired.zip", "")
	kept := rig.hourlyRun(t, 4, `backups\dir\shared.zip`, "")
	keptByOther := other.hourlyRun(t, 1, "", "dir/other.json")

	require.NoError(t, rig.svc.applyRetention(t.Context(), rig.instanceID, rig.settings))

	rig.requireRuns(t, kept)
	other.requireRuns(t, keptByOther)
	require.FileExists(t, shared)
	require.FileExists(t, usedByOther)
	require.NoFileExists(t, own)
	require.NoFileExists(t, expiredByTwo)
}

func TestRetentionRetriesFilesItCouldNotRemoveSQLite(t *testing.T) {
	t.Parallel()
	checkRetentionRetriesFilesItCouldNotRemove(t, setupTestBackupDB(t))
}

func TestRetentionRetriesFilesItCouldNotRemovePostgresIntegration(t *testing.T) {
	t.Parallel()
	checkRetentionRetriesFilesItCouldNotRemove(t, testdb.NewMigratedPostgres(t, "backups-retention-locked"))
}

func checkRetentionRetriesFilesItCouldNotRemove(t *testing.T, db *database.DB) {
	rig := newRetentionRig(t, db, 1)
	blocker := rig.writeFile(t, "locked.json/blocker")
	lockedManifest := filepath.Dir(blocker)
	lockedArchive := rig.writeFile(t, "locked.zip")
	expiredManifest := rig.writeFile(t, "expired.json")
	keptManifest := rig.writeFile(t, "kept.json")

	locked := rig.hourlyRun(t, 1, "backups/locked.json", "backups/locked.zip")
	rig.hourlyRun(t, 2, "backups/expired.json", "backups/missing.zip")
	kept := rig.hourlyRun(t, 3, "backups/kept.json", "")

	require.NoError(t, rig.svc.applyRetention(t.Context(), rig.instanceID, rig.settings))
	rig.requireRuns(t, locked, kept)
	require.DirExists(t, lockedManifest)
	require.NoFileExists(t, lockedArchive)
	require.NoFileExists(t, expiredManifest)

	require.NoError(t, os.Remove(blocker))
	require.NoError(t, rig.svc.applyRetention(t.Context(), rig.instanceID, rig.settings))
	rig.requireRuns(t, kept)
	require.NoDirExists(t, lockedManifest)
	require.FileExists(t, keptManifest)
}

func TestRetentionRetriesRunsItCouldNotRemoveSQLite(t *testing.T) {
	t.Parallel()
	checkRetentionRetriesRunsItCouldNotRemove(t, setupTestBackupDB(t))
}

func TestRetentionRetriesRunsItCouldNotRemovePostgresIntegration(t *testing.T) {
	t.Parallel()
	checkRetentionRetriesRunsItCouldNotRemove(t, testdb.NewMigratedPostgres(t, "backups-retention-rows"))
}

func checkRetentionRetriesRunsItCouldNotRemove(t *testing.T, db *database.DB) {
	rig := newRetentionRig(t, db, 1)
	shared := rig.writeFile(t, "shared.json")
	expired := rig.hourlyRun(t, 1, "backups/shared.json", "backups/expired.zip")
	kept := rig.hourlyRun(t, 2, "backups/shared.json", "")

	allowRemoval := rejectChanges(t, db, "DELETE", "instance_backup_runs")
	require.NoError(t, rig.svc.applyRetention(t.Context(), rig.instanceID, rig.settings))
	rig.requireRuns(t, expired, kept)
	require.FileExists(t, shared)

	allowRemoval()
	require.NoError(t, rig.svc.applyRetention(t.Context(), rig.instanceID, rig.settings))
	rig.requireRuns(t, kept)
	require.FileExists(t, shared)
}

func TestRetentionCleansUpWhenAnExpiredRunIsAlreadyGone(t *testing.T) {
	t.Parallel()
	rig := newRetentionRig(t, setupTestBackupDB(t), 1)
	manifest := rig.writeFile(t, "expired.json")
	gone := rig.hourlyRun(t, 1, "backups/gone.json", "")
	expired := rig.hourlyRun(t, 2, "backups/expired.json", "")
	require.NoError(t, rig.svc.DeleteRun(t.Context(), gone))

	require.NoError(t, rig.svc.cleanupRunFiles(t.Context(), []int64{gone, expired}))
	rig.requireRuns(t)
	require.NoFileExists(t, manifest)
}
