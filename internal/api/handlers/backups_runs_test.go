// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/backups"
	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type heldLiveState struct {
	entered chan struct{}
	release chan struct{}
}

func (h heldLiveState) GetAllTorrentRefs(context.Context, int) ([]*qbt.Torrent, error) {
	h.entered <- struct{}{}
	<-h.release
	return nil, nil
}

func (heldLiveState) GetCategories(context.Context, int) (map[string]qbt.Category, error) {
	return nil, nil
}

func (heldLiveState) GetTags(context.Context, int) ([]string, error) { return nil, nil }

func (heldLiveState) OmitsTrackersOnExport(context.Context, int) (bool, error) { return false, nil }

func (heldLiveState) ExportTorrent(context.Context, int, string) ([]byte, string, string, error) {
	return nil, "", "", nil
}

type listedRuns struct {
	Runs    []jsontext.Value         `json:"runs"`
	HasMore bool                     `json:"hasMore"`
	Total   int                      `json:"total"`
	Restore *backups.RestoreProgress `json:"restore"`
}

func createBackupTestInstances(t *testing.T, db *database.DB, count int) {
	t.Helper()
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	for i := range count {
		_, err := instances.Create(t.Context(), "Seedbox "+strconv.Itoa(i+1), "http://127.0.0.1:8080", "user", "pass", nil, nil, false, nil)
		require.NoError(t, err)
	}
}

func listRuns(t *testing.T, handler *BackupsHandler, instanceID int, limit int) (listedRuns, string) {
	t.Helper()
	req := newRequestWithParamsAndQuery(http.MethodGet, "/runs", map[string]string{"instanceID": strconv.Itoa(instanceID)}, map[string]string{"limit": strconv.Itoa(limit)})
	rec := httptest.NewRecorder()
	handler.ListRuns(rec, req)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var listed listedRuns
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &listed))
	return listed, rec.Body.String()
}

func TestBackupRunsCountEveryRunOfTheInstance(t *testing.T) {
	handler, db, dataDir := setupTestBackupHandler(t)
	createBackupTestInstances(t, db, 2)
	for _, instanceID := range []int{1, 1, 1, 2} {
		createTestBackupRun(t, db, dataDir, instanceID)
	}

	listed, _ := listRuns(t, handler, 1, 2)

	require.Len(t, listed.Runs, 2)
	require.True(t, listed.HasMore)
	require.Equal(t, 3, listed.Total)
}

func TestBackupRunsShowTheRestoreOfTheirInstanceWhileItRuns(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "backups-restore-progress")
	dataDir := t.TempDir()
	live := heldLiveState{entered: make(chan struct{}), release: make(chan struct{})}
	handler := NewBackupsHandler(backups.NewService(models.NewBackupStore(db), live, backups.Config{DataDir: dataDir, WorkerCount: 1}, nil))
	createBackupTestInstances(t, db, 1)
	run := createTestBackupRun(t, db, dataDir, 1)

	restored := make(chan struct{})
	go func() {
		req := newRequestWithParams(http.MethodPost, "/restore", map[string]string{"instanceID": "1", "runID": strconv.FormatInt(run.ID, 10)})
		req.Body = http.NoBody
		handler.ExecuteRestore(httptest.NewRecorder(), req)
		close(restored)
	}()
	<-live.entered

	listed, _ := listRuns(t, handler, 1, 25)
	require.Equal(t, &backups.RestoreProgress{RunID: run.ID, Stage: backups.RestoreStagePlanning}, listed.Restore)
	_, otherBody := listRuns(t, handler, 2, 25)
	require.NotContains(t, otherBody, `"restore"`)

	close(live.release)
	<-restored
	_, body := listRuns(t, handler, 1, 25)
	require.NotContains(t, body, `"restore"`)
}

func TestASecondRestoreOfAnInstanceGetsAConflictWhileTheFirstRuns(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "backups-restore-conflict")
	dataDir := t.TempDir()
	live := heldLiveState{entered: make(chan struct{}), release: make(chan struct{})}
	handler := NewBackupsHandler(backups.NewService(models.NewBackupStore(db), live, backups.Config{DataDir: dataDir, WorkerCount: 1}, nil))
	createBackupTestInstances(t, db, 1)
	run := createTestBackupRun(t, db, dataDir, 1)
	restore := func(answers chan<- *httptest.ResponseRecorder) {
		req := newRequestWithParams(http.MethodPost, "/restore", map[string]string{"instanceID": "1", "runID": strconv.FormatInt(run.ID, 10)})
		req.Body = http.NoBody
		rec := httptest.NewRecorder()
		handler.ExecuteRestore(rec, req)
		answers <- rec
	}

	first := make(chan *httptest.ResponseRecorder, 1)
	go restore(first)
	<-live.entered

	second := make(chan *httptest.ResponseRecorder, 1)
	go restore(second)
	select {
	case rec := <-second:
		require.Equal(t, http.StatusConflict, rec.Code)
		require.Contains(t, rec.Body.String(), "A restore of this instance is already running")
	case <-live.entered:
		t.Fatal("the second restore reached qBittorrent while the first ran")
	}

	close(live.release)
	require.NotEqual(t, http.StatusConflict, (<-first).Code)
}
