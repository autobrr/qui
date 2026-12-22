// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json/v2"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	localbackend "github.com/autobrr/qui/internal/fsops/local"
	remotebackend "github.com/autobrr/qui/internal/fsops/remote"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/orphanscan"
	"github.com/autobrr/qui/internal/testutil/sshtest"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestOrphanScanSettings_CategoryPathsRequireDefaultSavePath(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "orphan-scan-settings")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "test", "http://example.invalid", "", "", nil, nil, false, new(true))
	require.NoError(t, err)
	store := models.NewOrphanScanStore(db)
	handler := NewOrphanScanHandler(store, instances, nil)
	router := chi.NewRouter()
	router.Method(http.MethodPut, "/api/instances/{instanceID}/orphan-scan/settings", Stated(handler.UpdateSettings))
	url := fmt.Sprintf("/api/instances/%d/orphan-scan/settings", instance.ID)

	for _, step := range []struct {
		name string
		body string
		want bool
	}{
		{"enable both", `{"scanDefaultSavePath":true,"scanCategoryPaths":true}`, true},
		{"disable default only", `{"scanDefaultSavePath":false}`, false},
		{"enable categories only", `{"scanCategoryPaths":true}`, false},
	} {
		t.Run(step.name, func(t *testing.T) {
			resp := httptest.NewRecorder()
			router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), http.MethodPut, url, strings.NewReader(step.body)))
			require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
			var updated models.OrphanScanSettings
			require.NoError(t, json.Unmarshal(resp.Body.Bytes(), &updated))
			require.Equal(t, step.want, updated.ScanCategoryPaths)
			stored, err := store.GetSettings(t.Context(), instance.ID)
			require.NoError(t, err)
			require.Equal(t, step.want, stored.ScanCategoryPaths)
		})
	}
}

func TestOrphanScanSettings_IgnorePathsUseTheBackendDialect(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "orphan-scan-ignore-dialect")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	store := models.NewOrphanScanStore(db)
	pool := fsops.NewPoolWithRemote(instances, localbackend.NewBackend(), func(inst *models.Instance) fsops.Backend {
		return remotebackend.New(nil, inst)
	})
	service := orphanscan.NewService(orphanscan.DefaultConfig(), instances, store, nil, nil, pool)
	router := newOrphanScanRouter(NewOrphanScanHandler(store, instances, service))

	remote := newOrphanScanInstance(t, instances, models.FilesystemModeRemote)
	resp := httptest.NewRecorder()
	url := fmt.Sprintf("/api/instances/%d/orphan-scan/settings", remote.ID)
	router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), http.MethodPut, url, strings.NewReader(`{"ignorePaths":["//data/skip/"]}`)))
	require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
	stored, err := store.GetSettings(t.Context(), remote.ID)
	require.NoError(t, err)
	require.Equal(t, []string{"/data/skip"}, stored.IgnorePaths)

	local := newOrphanScanInstance(t, instances, models.FilesystemModeLocal)
	resp = httptest.NewRecorder()
	url = fmt.Sprintf("/api/instances/%d/orphan-scan/settings", local.ID)
	router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), http.MethodPut, url, strings.NewReader(`{"ignorePaths":["data/skip"]}`)))
	require.Equal(t, http.StatusBadRequest, resp.Code, resp.Body.String())
}

func newOrphanScanInstance(t *testing.T, instances *models.InstanceStore, mode models.FilesystemMode) *models.Instance {
	t.Helper()

	instance, err := instances.Create(t.Context(), "test", "http://example.invalid", "", "", nil, nil, false, new(mode == models.FilesystemModeLocal))
	require.NoError(t, err)
	if mode == models.FilesystemModeRemote {
		require.NoError(t, instances.SetSSHCredentials(t.Context(), instance.ID, "box.example", 22, "qui", sshtest.PrivateKey("")))
		require.NoError(t, instances.SetHostKeyPin(t.Context(), instance.ID, "box.example", 22, sshtest.NewSigner().PublicKey().Marshal()))
	}
	instance, err = instances.Get(t.Context(), instance.ID)
	require.NoError(t, err)
	require.Equal(t, mode, models.FilesystemAccessMode(instance))
	return instance
}

func newOrphanScanRouter(handler *OrphanScanHandler) *chi.Mux {
	router := chi.NewRouter()
	router.Route("/api/instances/{instanceID}/orphan-scan", func(r chi.Router) {
		r.Method(http.MethodGet, "/settings", Stated(handler.GetSettings))
		r.Method(http.MethodPut, "/settings", Stated(handler.UpdateSettings))
		r.Method(http.MethodPost, "/scan", Stated(handler.TriggerScan))
		r.Method(http.MethodGet, "/runs", Stated(handler.ListRuns))
		r.Method(http.MethodGet, "/runs/{runID}", Stated(handler.GetRun))
		r.Method(http.MethodPost, "/runs/{runID}/confirm", Stated(handler.ConfirmDeletion))
		r.Method(http.MethodDelete, "/runs/{runID}", Stated(handler.CancelRun))
	})
	return router
}

func TestOrphanScan_RoutesAdmitLocalAndRemoteInstances(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "orphan-scan-gate")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	router := newOrphanScanRouter(NewOrphanScanHandler(models.NewOrphanScanStore(db), instances, nil))

	for _, mode := range []models.FilesystemMode{models.FilesystemModeLocal, models.FilesystemModeRemote, models.FilesystemModeNone} {
		instance := newOrphanScanInstance(t, instances, mode)
		base := fmt.Sprintf("/api/instances/%d/orphan-scan", instance.ID)
		for _, route := range []struct{ method, path, body string }{
			{http.MethodGet, "/settings", ""},
			{http.MethodPut, "/settings", "{}"},
			{http.MethodPost, "/scan", ""},
			{http.MethodGet, "/runs", ""},
			{http.MethodGet, "/runs/999", ""},
			{http.MethodPost, "/runs/999/confirm", ""},
			{http.MethodDelete, "/runs/999", ""},
		} {
			t.Run(string(mode)+" "+route.method+" "+route.path, func(t *testing.T) {
				resp := httptest.NewRecorder()
				router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), route.method, base+route.path, strings.NewReader(route.body)))
				if mode == models.FilesystemModeNone {
					require.Equal(t, http.StatusForbidden, resp.Code, resp.Body.String())
					return
				}
				require.NotEqual(t, http.StatusForbidden, resp.Code, resp.Body.String())
			})
		}
	}
}

func TestOrphanScan_RoutesAnswerNotFoundForUnknownInstance(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "orphan-scan-unknown-instance")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	router := newOrphanScanRouter(NewOrphanScanHandler(models.NewOrphanScanStore(db), instances, nil))

	for _, route := range []struct{ method, path, body string }{
		{http.MethodGet, "/settings", ""},
		{http.MethodPut, "/settings", "{}"},
		{http.MethodPost, "/scan", ""},
		{http.MethodGet, "/runs", ""},
		{http.MethodGet, "/runs/999", ""},
		{http.MethodPost, "/runs/999/confirm", ""},
		{http.MethodDelete, "/runs/999", ""},
	} {
		t.Run(route.method+" "+route.path, func(t *testing.T) {
			resp := httptest.NewRecorder()
			router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), route.method, "/api/instances/404/orphan-scan"+route.path, strings.NewReader(route.body)))
			require.Equal(t, http.StatusNotFound, resp.Code, resp.Body.String())
			require.JSONEq(t, `{"error":"Instance not found"}`, resp.Body.String())
		})
	}
}

func TestOrphanScan_ConfirmConflictsNameTheirReason(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "orphan-scan-confirm-conflicts")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	store := models.NewOrphanScanStore(db)
	service := orphanscan.NewService(orphanscan.DefaultConfig(), instances, store, nil, nil, nil)
	router := newOrphanScanRouter(NewOrphanScanHandler(store, instances, service))
	instance := newOrphanScanInstance(t, instances, models.FilesystemModeRemote)

	previewRun := func(mode models.FilesystemMode) int64 {
		runID, err := store.CreateRunIfNoActive(t.Context(), instance.ID, "manual")
		require.NoError(t, err)
		require.NoError(t, store.UpdateRunFilesystemMode(t.Context(), runID, mode, ""))
		require.NoError(t, store.UpdateRunStatus(t.Context(), runID, "preview_ready"))
		return runID
	}
	confirm := func(runID int64) *httptest.ResponseRecorder {
		resp := httptest.NewRecorder()
		url := fmt.Sprintf("/api/instances/%d/orphan-scan/runs/%d/confirm", instance.ID, runID)
		router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), http.MethodPost, url, nil))
		return resp
	}

	remoteRun := previewRun(models.FilesystemModeRemote)
	unsupported := confirm(remoteRun)
	require.Equal(t, http.StatusConflict, unsupported.Code, unsupported.Body.String())
	require.Contains(t, unsupported.Body.String(), orphanscan.RemoteNoIdentityMessage)
	kept, err := store.GetRun(t.Context(), remoteRun)
	require.NoError(t, err)
	require.Equal(t, "preview_ready", string(kept.Status))
	require.NoError(t, store.UpdateRunStatus(t.Context(), remoteRun, "canceled"))

	localRun := previewRun(models.FilesystemModeLocal)
	changed := confirm(localRun)
	require.Equal(t, http.StatusConflict, changed.Code, changed.Body.String())
	require.Contains(t, changed.Body.String(), orphanscan.FilesystemModeChangedMessage)
	require.NotEqual(t, unsupported.Body.String(), changed.Body.String())
}

func TestOrphanScan_TriggerReplacesOnlyARemotePreview(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "orphan-scan-replace-preview")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	store := models.NewOrphanScanStore(db)
	service := orphanscan.NewService(orphanscan.DefaultConfig(), instances, store, nil, nil, nil)
	t.Cleanup(service.WaitForRuns)
	hub, events := newActivityHub(t)
	service.SetActivityPublisher(hub)
	router := newOrphanScanRouter(NewOrphanScanHandler(store, instances, service))

	previewWithFiles := func(instanceID int, mode models.FilesystemMode, identityComplete bool) int64 {
		runID, err := store.CreateRunIfNoActive(t.Context(), instanceID, "manual")
		require.NoError(t, err)
		require.NoError(t, store.UpdateRunFilesystemMode(t.Context(), runID, mode, ""))
		require.NoError(t, store.UpdateRunIdentityComplete(t.Context(), runID, identityComplete))
		require.NoError(t, store.UpdateRunFoundStats(t.Context(), runID, 2, false, 20))
		require.NoError(t, store.UpdateRunStatus(t.Context(), runID, "preview_ready"))
		return runID
	}
	trigger := func(instanceID int) *httptest.ResponseRecorder {
		resp := httptest.NewRecorder()
		url := fmt.Sprintf("/api/instances/%d/orphan-scan/scan", instanceID)
		router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), http.MethodPost, url, nil))
		return resp
	}
	status := func(runID int64) string {
		run, err := store.GetRun(t.Context(), runID)
		require.NoError(t, err)
		return string(run.Status)
	}

	remote := newOrphanScanInstance(t, instances, models.FilesystemModeRemote)
	oldRemote := previewWithFiles(remote.ID, models.FilesystemModeRemote, false)
	accepted := trigger(remote.ID)
	require.Equal(t, http.StatusAccepted, accepted.Code, accepted.Body.String())
	var body struct {
		RunID int64 `json:"runId"`
	}
	require.NoError(t, json.Unmarshal(accepted.Body.Bytes(), &body))
	require.Equal(t, "canceled", status(oldRemote))
	waitForActivity(t, events, func() bool { return status(body.RunID) == "failed" })

	local := newOrphanScanInstance(t, instances, models.FilesystemModeLocal)
	oldLocal := previewWithFiles(local.ID, models.FilesystemModeLocal, true)
	conflict := trigger(local.ID)
	require.Equal(t, http.StatusConflict, conflict.Code, conflict.Body.String())
	require.Contains(t, conflict.Body.String(), fmt.Sprintf("runId=%d status=preview_ready", oldLocal))
	require.Equal(t, "preview_ready", status(oldLocal))

	localIncomplete := newOrphanScanInstance(t, instances, models.FilesystemModeLocal)
	oldLocalIncomplete := previewWithFiles(localIncomplete.ID, models.FilesystemModeLocal, false)
	acceptedLocal := trigger(localIncomplete.ID)
	require.Equal(t, http.StatusAccepted, acceptedLocal.Code, acceptedLocal.Body.String())
	require.NoError(t, json.Unmarshal(acceptedLocal.Body.Bytes(), &body))
	require.Equal(t, "canceled", status(oldLocalIncomplete))
	waitForActivity(t, events, func() bool { return status(body.RunID) == "failed" })
}

func TestOrphanScan_RunsListCountsScanPathsAndOneRunListsThem(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "orphan-scan-path-count")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	store := models.NewOrphanScanStore(db)
	router := newOrphanScanRouter(NewOrphanScanHandler(store, instances, nil))
	instance := newOrphanScanInstance(t, instances, models.FilesystemModeLocal)

	runID, err := store.CreateRunIfNoActive(t.Context(), instance.ID, "manual")
	require.NoError(t, err)
	require.NoError(t, store.UpdateRunScanPaths(t.Context(), runID, []string{"/data/tv", "/data/movies"}))

	get := func(path string) map[string]any {
		resp := httptest.NewRecorder()
		url := fmt.Sprintf("/api/instances/%d/orphan-scan%s", instance.ID, path)
		router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), http.MethodGet, url, nil))
		require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
		var body any
		require.NoError(t, json.Unmarshal(resp.Body.Bytes(), &body))
		if list, ok := body.([]any); ok {
			require.Len(t, list, 1)
			body = list[0]
		}
		return body.(map[string]any)
	}

	listed := get("/runs")
	require.InDelta(t, 2, listed["scanPathCount"], 0)
	require.NotContains(t, listed, "scanPaths")
	require.NotContains(t, listed, "progress")

	one := get(fmt.Sprintf("/runs/%d?limit=1", runID))
	require.InDelta(t, 2, one["scanPathCount"], 0)
	require.Equal(t, []any{"/data/tv", "/data/movies"}, one["scanPaths"])
	require.NotContains(t, one, "progress")
}

func TestOrphanScan_AFinishedRunListsNoProgress(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "orphan-scan-finished-progress")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	store := models.NewOrphanScanStore(db)
	service := orphanscan.NewService(orphanscan.DefaultConfig(), instances, store, nil, nil, nil)
	router := newOrphanScanRouter(NewOrphanScanHandler(store, instances, service))
	instance := newOrphanScanInstance(t, instances, models.FilesystemModeLocal)

	runID, err := store.CreateRunIfNoActive(t.Context(), instance.ID, "manual")
	require.NoError(t, err)
	require.NoError(t, store.UpdateRunCompleted(t.Context(), runID, 0, 0, 0, ""))

	resp := httptest.NewRecorder()
	url := fmt.Sprintf("/api/instances/%d/orphan-scan/runs", instance.ID)
	router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), http.MethodGet, url, nil))
	require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
	var runs []map[string]any
	require.NoError(t, json.Unmarshal(resp.Body.Bytes(), &runs))
	require.Len(t, runs, 1)
	require.Equal(t, "completed", runs[0]["status"])
	require.NotContains(t, runs[0], "progress")
}
