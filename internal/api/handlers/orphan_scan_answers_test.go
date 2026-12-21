// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/orphanscan"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestOrphanScan_AnswersKeepTheirBytes(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "orphan-scan-answer-bytes")
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	store := models.NewOrphanScanStore(db)
	service := orphanscan.NewService(orphanscan.DefaultConfig(), instances, store, nil, nil, nil)
	t.Cleanup(service.WaitForRuns)
	router := newOrphanScanRouter(NewOrphanScanHandler(store, instances, service))
	send := func(method, url string) *httptest.ResponseRecorder {
		resp := httptest.NewRecorder()
		router.ServeHTTP(resp, httptest.NewRequestWithContext(t.Context(), method, url, nil))
		return resp
	}

	canceling := newOrphanScanInstance(t, instances, models.FilesystemModeLocal)
	pending, err := store.CreateRunIfNoActive(t.Context(), canceling.ID, "manual")
	require.NoError(t, err)
	canceled := send(http.MethodDelete, fmt.Sprintf("/api/instances/%d/orphan-scan/runs/%d", canceling.ID, pending))
	require.Equal(t, http.StatusOK, canceled.Code, canceled.Body.String())
	require.Equal(t, fmt.Appendf(nil, "{\"status\":%q}\n", "canceled"), canceled.Body.Bytes())

	confirming := newOrphanScanInstance(t, instances, models.FilesystemModeLocal)
	preview, err := store.CreateRunIfNoActive(t.Context(), confirming.ID, "manual")
	require.NoError(t, err)
	require.NoError(t, store.UpdateRunFilesystemMode(t.Context(), preview, models.FilesystemModeLocal, ""))
	require.NoError(t, store.UpdateRunIdentityComplete(t.Context(), preview, true))
	require.NoError(t, store.UpdateRunStatus(t.Context(), preview, "preview_ready"))
	confirmed := send(http.MethodPost, fmt.Sprintf("/api/instances/%d/orphan-scan/runs/%d/confirm", confirming.ID, preview))
	require.Equal(t, http.StatusAccepted, confirmed.Code, confirmed.Body.String())
	require.Equal(t, fmt.Appendf(nil, "{\"status\":%q}\n", "deleting"), confirmed.Body.Bytes())
	service.WaitForRuns()

	scanning := newOrphanScanInstance(t, instances, models.FilesystemModeLocal)
	started := send(http.MethodPost, fmt.Sprintf("/api/instances/%d/orphan-scan/scan", scanning.ID))
	require.Equal(t, http.StatusAccepted, started.Code, started.Body.String())
	runs, err := store.ListRuns(t.Context(), scanning.ID, 1)
	require.NoError(t, err)
	require.Len(t, runs, 1)
	require.Equal(t, fmt.Appendf(nil, "{\"runId\":%d}\n", runs[0].ID), started.Body.Bytes())
}
