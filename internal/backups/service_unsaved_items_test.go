// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import (
	"context"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/notifications"
)

type eventRecorder struct {
	events []notifications.Event
}

func (r *eventRecorder) Notify(_ context.Context, event notifications.Event) {
	r.events = append(r.events, event)
}

func TestBackupSucceedsOnlyWhenItsTorrentListIsSaved(t *testing.T) {
	t.Parallel()

	torrent := qbt.Torrent{Hash: strings.Repeat("a", 40), Name: "Show.S01E01-GRP", TotalSize: 123}
	tests := []struct {
		name       string
		torrents   []qbt.Torrent
		failWrites bool
		wantStatus models.BackupRunStatus
		wantEvent  notifications.EventType
	}{
		{"saved list", []qbt.Torrent{torrent}, false, models.BackupRunStatusSuccess, notifications.EventBackupSucceeded},
		{"unsaved list", []qbt.Torrent{torrent}, true, models.BackupRunStatusFailed, notifications.EventBackupFailed},
		{"no torrents to save", nil, true, models.BackupRunStatusSuccess, notifications.EventBackupSucceeded},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			ctx := t.Context()
			db := setupTestBackupDB(t)
			instanceID := insertTestInstance(t, db, "unsaved-list")
			store := models.NewBackupStore(db)
			settings := models.DefaultBackupSettings(instanceID)
			settings.KeepHourly = 1
			require.NoError(t, store.UpsertSettings(ctx, settings))

			requestedAt := time.Unix(0, 0).UTC()
			newRun := func(status models.BackupRunStatus) int64 {
				requestedAt = requestedAt.Add(time.Hour)
				run := &models.BackupRun{InstanceID: instanceID, Kind: models.BackupRunKindHourly, Status: status, RequestedBy: "tester", RequestedAt: requestedAt}
				require.NoError(t, store.CreateRun(ctx, run))
				return run.ID
			}
			older := newRun(models.BackupRunStatusSuccess)
			require.NoError(t, store.InsertItems(ctx, older, []models.BackupItem{{TorrentHash: strings.Repeat("b", 40), Name: "Older", SizeBytes: 1}}))
			current := newRun(models.BackupRunStatusPending)

			if tt.failWrites {
				_, err := db.ExecContext(ctx, `CREATE TRIGGER fail_items BEFORE INSERT ON instance_backup_items BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
				require.NoError(t, err)
			}

			dataDir := t.TempDir()
			recorder := &eventRecorder{}
			svc := NewService(store, &stubBackupSyncManager{torrents: tt.torrents, exportData: []byte("d4:infod4:name1:aee")}, Config{WorkerCount: 1, DataDir: dataDir}, recorder)
			svc.handleJob(ctx, job{runID: current, instanceID: instanceID, kind: models.BackupRunKindHourly})

			run, err := store.GetRun(ctx, current)
			require.NoError(t, err)
			require.Equal(t, tt.wantStatus, run.Status)
			require.Len(t, recorder.events, 1)
			require.Equal(t, tt.wantEvent, recorder.events[0].Type)

			runIDs, err := store.ListRunIDs(ctx, instanceID)
			require.NoError(t, err)
			if tt.wantStatus == models.BackupRunStatusSuccess {
				require.Nil(t, run.ErrorMessage)
				require.Equal(t, []int64{current}, runIDs)
				items, err := store.ListItems(ctx, current)
				require.NoError(t, err)
				require.Len(t, items, len(tt.torrents))
				return
			}

			require.NotNil(t, run.ErrorMessage)
			require.Contains(t, *run.ErrorMessage, "disk full")
			require.Equal(t, []int64{current, older}, runIDs, "a failed run deletes no older backup")

			require.NotNil(t, run.ManifestPath)
			manifest := svc.ResolveBackupPath(*run.ManifestPath)
			require.FileExists(t, manifest)
			require.NoError(t, svc.DeleteRun(ctx, current))
			require.NoFileExists(t, manifest)
		})
	}
}
