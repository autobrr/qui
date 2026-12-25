// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/klauspost/compress/zstd"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

var (
	seededHash    = strings.Repeat("a", 40)
	crossSeedHash = strings.Repeat("b", 40)
	idleHash      = strings.Repeat("c", 40)
	skippedHash   = strings.Repeat("d", 40)

	seededRecord = `{"hash":"` + seededHash + `","uploadedBytes":5,"downloadedBytes":0,"activeSeconds":0,"seedingSeconds":0,"addedAt":1700000000,"completedAt":null,"lastSeenCompleteAt":null,"lastActivityAt":0}`
)

type countersReader struct {
	*stubBackupSyncManager
	calls []string
}

func (r *countersReader) GetAllTorrentRefs(ctx context.Context, instanceID int) ([]*qbt.Torrent, error) {
	r.calls = append(r.calls, "torrents")
	refs, err := r.stubBackupSyncManager.GetAllTorrentRefs(ctx, instanceID)
	r.torrents = nil
	return refs, err
}

func (r *countersReader) GetCategories(ctx context.Context, instanceID int) (map[string]qbt.Category, error) {
	r.calls = append(r.calls, "categories")
	return r.stubBackupSyncManager.GetCategories(ctx, instanceID)
}

func (r *countersReader) GetTags(ctx context.Context, instanceID int) ([]string, error) {
	r.calls = append(r.calls, "tags")
	return r.stubBackupSyncManager.GetTags(ctx, instanceID)
}

type countersRig struct {
	service    *Service
	store      *models.BackupStore
	reader     *countersReader
	instanceID int
	root       string
	db         *database.DB
}

func newCountersRig(t *testing.T, db *database.DB) *countersRig {
	t.Helper()
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "counters", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	root := t.TempDir()
	reader := &countersReader{stubBackupSyncManager: &stubBackupSyncManager{
		exportData: []byte("d4:infod4:name7:exampleee"), exportName: "example",
	}}
	store := models.NewBackupStore(db)
	service := NewService(store, reader, Config{BackupDir: root, WorkerCount: 1, ExportThrottle: time.Nanosecond}, nil)
	return &countersRig{service: service, store: store, reader: reader, instanceID: instance.ID, root: root, db: db}
}

func (r *countersRig) backup(t *testing.T, kind models.BackupRunKind, torrents ...qbt.Torrent) *models.BackupRun {
	t.Helper()
	r.reader.torrents = torrents
	r.reader.calls = nil
	run := &models.BackupRun{InstanceID: r.instanceID, Kind: kind, Status: models.BackupRunStatusPending, RequestedBy: "test", RequestedAt: time.Now().UTC()}
	require.NoError(t, r.store.CreateRun(t.Context(), run))
	r.service.handleJob(t.Context(), job{runID: run.ID, instanceID: r.instanceID, kind: kind})
	run, err := r.store.GetRun(t.Context(), run.ID)
	require.NoError(t, err)
	require.Equal(t, models.BackupRunStatusSuccess, run.Status)
	return run
}

func (r *countersRig) counters(t *testing.T, run *models.BackupRun) map[string]torrentCounters {
	t.Helper()
	manifest, data, err := r.service.loadManifestWithCounters(t.Context(), run.ID)
	require.NoError(t, err)
	require.NotNil(t, manifest.LifetimeCounters)
	require.Equal(t, models.LifetimeCountersAvailable, manifest.LifetimeCounters.State)
	require.Equal(t, int64(len(data)), manifest.LifetimeCounters.SizeBytes)
	torrents, err := decodeLifetimeCounters(data, manifestHashes(manifest.Items))
	require.NoError(t, err)
	byHash := make(map[string]torrentCounters, len(torrents))
	for _, torrent := range torrents {
		byHash[torrent.Hash] = torrent
	}
	return byHash
}

func countedTorrent(hash string, uploaded, seedingSeconds int64) qbt.Torrent {
	return qbt.Torrent{
		Hash: hash, Name: "example", TotalSize: 100,
		Uploaded: uploaded, UploadedSession: 7, Downloaded: 100, DownloadedSession: 3,
		TimeActive: seedingSeconds + 50, SeedingTime: seedingSeconds,
		AddedOn: 1_700_000_000, CompletionOn: 1_700_000_100, SeenComplete: 1_700_000_200, LastActivity: 1_700_000_300,
	}
}

func TestEachBackupRunKeepsItsOwnLifetimeCountersSQLite(t *testing.T) {
	t.Parallel()
	checkEachBackupRunKeepsItsOwnLifetimeCounters(t, setupTestBackupDB(t))
}

func TestEachBackupRunKeepsItsOwnLifetimeCountersPostgresIntegration(t *testing.T) {
	t.Parallel()
	checkEachBackupRunKeepsItsOwnLifetimeCounters(t, testdb.NewMigratedPostgres(t, "backups-lifetime-counters"))
}

func checkEachBackupRunKeepsItsOwnLifetimeCounters(t *testing.T, db *database.DB) {
	ctx := t.Context()
	rig := newCountersRig(t, db)

	idle := qbt.Torrent{Hash: idleHash, Name: "example", TotalSize: 5, AddedOn: 1_700_000_000, CompletionOn: -1, SeenComplete: 0, LastActivity: 0}
	skipped := countedTorrent(skippedHash, 9, 9)
	skipped.InfohashV1, skipped.InfohashV2 = skippedHash, strings.Repeat("d", 64)

	first := rig.backup(t, models.BackupRunKindDaily, countedTorrent(seededHash, 2<<40, 400*86400), countedTorrent(crossSeedHash, 11, 60), idle, skipped)
	require.Equal(t, []string{"torrents", "categories", "tags"}, rig.reader.calls)
	require.EqualValues(t, 3, rig.reader.exportCalls.Load())

	idleAfter := idle
	idleAfter.CompletionOn = math.MaxUint32
	second := rig.backup(t, models.BackupRunKindDaily, countedTorrent(seededHash, 3<<40, 401*86400), countedTorrent(crossSeedHash, 12, 120), idleAfter, skipped)
	require.Equal(t, []string{"torrents", "categories", "tags"}, rig.reader.calls)
	require.EqualValues(t, 3, rig.reader.exportCalls.Load(), "the second run reuses the cached torrent files")

	var itemRows int
	require.NoError(t, db.QueryRowContext(ctx, "SELECT COUNT(*) FROM instance_backup_items").Scan(&itemRows))
	require.Equal(t, 3, itemRows, "changed counters leave the shared metadata alone")

	require.Equal(t, map[string]torrentCounters{
		seededHash: {
			Hash: seededHash, UploadedBytes: 2 << 40, DownloadedBytes: 100, ActiveSeconds: 400*86400 + 50, SeedingSeconds: 400 * 86400,
			AddedAt: new(int64(1_700_000_000)), CompletedAt: new(int64(1_700_000_100)), LastSeenCompleteAt: new(int64(1_700_000_200)), LastActivityAt: 1_700_000_300,
		},
		crossSeedHash: {
			Hash: crossSeedHash, UploadedBytes: 11, DownloadedBytes: 100, ActiveSeconds: 110, SeedingSeconds: 60,
			AddedAt: new(int64(1_700_000_000)), CompletedAt: new(int64(1_700_000_100)), LastSeenCompleteAt: new(int64(1_700_000_200)), LastActivityAt: 1_700_000_300,
		},
		idleHash: {Hash: idleHash, AddedAt: new(int64(1_700_000_000))},
	}, rig.counters(t, first))
	secondCounters := rig.counters(t, second)
	require.EqualValues(t, 3<<40, secondCounters[seededHash].UploadedBytes)
	require.Nil(t, secondCounters[idleHash].CompletedAt)

	listed, err := rig.store.ListRuns(ctx, rig.instanceID, 10, 0)
	require.NoError(t, err)
	require.Len(t, listed, 2)
	for _, run := range listed {
		require.Positive(t, run.LifetimeCounters.SizeBytes)
	}

	settings := models.DefaultBackupSettings(rig.instanceID)
	settings.KeepDaily = 1
	require.NoError(t, rig.service.applyRetention(ctx, rig.instanceID, settings))
	runIDs, err := rig.store.ListRunIDs(ctx, rig.instanceID)
	require.NoError(t, err)
	require.Len(t, runIDs, 1)
	expired, kept := first, second
	if runIDs[0] == first.ID {
		expired, kept = second, first
	}
	require.NoFileExists(t, rig.service.ResolveBackupPath(expired.LifetimeCountersPath))
	require.Len(t, rig.counters(t, kept), 3)

	require.NoError(t, rig.service.DeleteAllRuns(ctx, rig.instanceID))
	left, err := os.ReadDir(filepath.Join(rig.root, lifetimeCountersDir))
	require.NoError(t, err)
	require.Empty(t, left)
}

func TestBackupSucceedsWhenLifetimeCountersCannotBeWritten(t *testing.T) {
	t.Parallel()
	rig := newCountersRig(t, setupTestBackupDB(t))
	require.NoError(t, os.WriteFile(filepath.Join(rig.root, lifetimeCountersDir), nil, 0o600))

	run := rig.backup(t, models.BackupRunKindManual, countedTorrent(seededHash, 1, 1))

	require.Equal(t, &models.LifetimeCounters{State: models.LifetimeCountersUnavailable}, run.LifetimeCounters)
	require.Equal(t, 1, run.TorrentCount)
	archive, err := rig.service.LoadArchive(t.Context(), run)
	require.NoError(t, err)
	var body bytes.Buffer
	require.NoError(t, archive.Write(&body, ArchiveZip))
	require.Len(t, readZipEntries(t, body.Bytes()), 2)
}

func TestDamagedLifetimeCountersAreUnavailable(t *testing.T) {
	t.Parallel()
	compress := func(t *testing.T, body string) []byte {
		t.Helper()
		zw, err := zstd.NewWriter(nil)
		require.NoError(t, err)
		return zw.EncodeAll([]byte(body), nil)
	}
	tests := []struct {
		name   string
		damage func(t *testing.T, file string)
		want   models.LifetimeCountersState
	}{
		{"intact", func(*testing.T, string) {}, models.LifetimeCountersAvailable},
		{"missing", func(t *testing.T, file string) { require.NoError(t, os.Remove(file)) }, models.LifetimeCountersUnavailable},
		{"truncated", func(t *testing.T, file string) { require.NoError(t, os.Truncate(file, 20)) }, models.LifetimeCountersUnavailable},
		{"unknown version", func(t *testing.T, file string) {
			require.NoError(t, os.WriteFile(file, compress(t, `{"version":2,"torrents":[`+seededRecord+`]}`), 0o600))
		}, models.LifetimeCountersUnavailable},
		{"another torrent", func(t *testing.T, file string) {
			require.NoError(t, os.WriteFile(file, compress(t, `{"version":1,"torrents":[`+strings.Replace(seededRecord, seededHash, crossSeedHash, 1)+`]}`), 0o600))
		}, models.LifetimeCountersUnavailable},
		{"record without a counter", func(t *testing.T, file string) {
			require.NoError(t, os.WriteFile(file, compress(t, `{"version":1,"torrents":[`+strings.Replace(seededRecord, `"uploadedBytes":5,`, "", 1)+`]}`), 0o600))
		}, models.LifetimeCountersUnavailable},
		{"record with a null counter", func(t *testing.T, file string) {
			require.NoError(t, os.WriteFile(file, compress(t, `{"version":1,"torrents":[`+strings.Replace(seededRecord, `"uploadedBytes":5`, `"uploadedBytes":null`, 1)+`]}`), 0o600))
		}, models.LifetimeCountersUnavailable},
		{"record without a timestamp", func(t *testing.T, file string) {
			require.NoError(t, os.WriteFile(file, compress(t, `{"version":1,"torrents":[`+strings.Replace(seededRecord, `"completedAt":null,`, "", 1)+`]}`), 0o600))
		}, models.LifetimeCountersUnavailable},
		{"complete record", func(t *testing.T, file string) {
			require.NoError(t, os.WriteFile(file, compress(t, `{"version":1,"torrents":[`+seededRecord+`]}`), 0o600))
		}, models.LifetimeCountersAvailable},
		{"no torrents", func(t *testing.T, file string) {
			require.NoError(t, os.WriteFile(file, compress(t, `{"version":1,"torrents":[]}`), 0o600))
		}, models.LifetimeCountersUnavailable},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			rig := newCountersRig(t, setupTestBackupDB(t))
			run := rig.backup(t, models.BackupRunKindManual, countedTorrent(seededHash, 1, 1))
			tc.damage(t, rig.service.ResolveBackupPath(run.LifetimeCountersPath))

			for _, mode := range []RestoreMode{RestoreModeIncremental, RestoreModeOverwrite, RestoreModeComplete} {
				plan, err := rig.service.PlanRestoreDiff(t.Context(), run.ID, mode, nil)
				require.NoError(t, err)
				require.Equal(t, tc.want, plan.LifetimeCounters.State)
				require.Len(t, plan.Torrents.Add, 1)
			}

			archive, err := rig.service.LoadArchive(t.Context(), run)
			require.NoError(t, err)
			var body bytes.Buffer
			require.NoError(t, archive.Write(&body, ArchiveZip))
			entries := readZipEntries(t, body.Bytes())
			var manifest Manifest
			require.NoError(t, json.Unmarshal(entries["manifest.json"].data, &manifest))
			require.Equal(t, tc.want, manifest.LifetimeCounters.State)
			_, exported := entries[LifetimeCountersFileName]
			require.Equal(t, tc.want == models.LifetimeCountersAvailable, exported)
		})
	}
}

func TestCleanupOrphanedLifetimeCounters(t *testing.T) {
	t.Parallel()
	rig := newCountersRig(t, setupTestBackupDB(t))
	run := rig.backup(t, models.BackupRunKindManual, countedTorrent(seededHash, 1, 1))
	dir := filepath.Join(rig.root, lifetimeCountersDir)
	old := time.Now().Add(-2 * orphanBlobMinAge)

	referenced := rig.service.ResolveBackupPath(run.LifetimeCountersPath)
	orphan := filepath.Join(dir, "run-900_20260101T000000Z_"+LifetimeCountersFileName)
	partial := orphan + ".tmp-1"
	fresh := filepath.Join(dir, "run-901_20260101T000000Z_"+LifetimeCountersFileName)
	foreign := filepath.Join(dir, "qui-backup_manifest.json")
	recoveryCopy := orphan + ".bak"
	for _, file := range []string{orphan, partial, fresh, foreign, recoveryCopy} {
		require.NoError(t, os.WriteFile(file, nil, 0o600))
	}
	for _, file := range []string{referenced, orphan, partial, foreign, recoveryCopy} {
		require.NoError(t, os.Chtimes(file, old, old))
	}

	rig.service.cleanupOrphanedLifetimeCounters(t.Context())

	for _, file := range []string{referenced, fresh, foreign, recoveryCopy} {
		require.FileExists(t, file)
	}
	for _, file := range []string{orphan, partial} {
		require.NoFileExists(t, file)
	}
}

func TestFailedDeleteKeepsLifetimeCounters(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	rig := newCountersRig(t, setupTestBackupDB(t))
	run := rig.backup(t, models.BackupRunKindDaily, countedTorrent(seededHash, 1, 1))
	_, err := rig.db.ExecContext(ctx, `CREATE TRIGGER keep_runs BEFORE DELETE ON instance_backup_runs BEGIN SELECT RAISE(ABORT, 'kept'); END`)
	require.NoError(t, err)

	require.Error(t, rig.service.DeleteRun(ctx, run.ID))
	require.NoError(t, rig.service.cleanupRunFiles(ctx, []int64{run.ID}))

	require.Len(t, rig.counters(t, run), 1)
}
