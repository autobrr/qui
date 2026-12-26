// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestARestoreRefusesABackupThatDidNotSucceedOrLostItsTorrentList(t *testing.T) {
	const liveTorrents = 8
	stub := qbtstub.New(t, t.TempDir())
	stub.AddCategory("tv", "")
	hashes := make([]string, 0, liveTorrents)
	for i := range liveTorrents {
		hash := fmt.Sprintf("%040x", i+1)
		hashes = append(hashes, hash)
		stub.Add(qbtstub.Torrent{Hash: hash, Name: fmt.Sprintf("Copper.Lane.S01E%02d.1080p.WEB-DL-GRP", i+1), Category: "tv"})
	}

	rig := newPermissionRig(t)
	instance, err := rig.deps.InstanceStore.Create(t.Context(), "seedbox", stub.URL, "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	store := models.NewBackupStore(rig.authDB)
	backup := func(status models.BackupRunStatus, torrentCount int) string {
		t.Helper()
		run := &models.BackupRun{InstanceID: instance.ID, Kind: models.BackupRunKindManual, Status: status, RequestedBy: "tester",
			RequestedAt: time.Unix(0, 0).UTC(), TorrentCount: torrentCount}
		require.NoError(t, store.CreateRun(t.Context(), run))
		return fmt.Sprintf("/api/instances/%d/backups/runs/%d/restore", instance.ID, run.ID)
	}
	cookie := rig.sessionCookie(t)

	refused := []struct {
		name string
		path string
		code string
		says string
	}{
		{"failed", backup(models.BackupRunStatusFailed, 0), "backup_unfinished", "did not finish"},
		{"canceled", backup(models.BackupRunStatusCanceled, 0), "backup_unfinished", "did not finish"},
		{"pending", backup(models.BackupRunStatusPending, 0), "backup_running", "still running"},
		{"running", backup(models.BackupRunStatusRunning, 0), "backup_running", "still running"},
		{"success without its list", backup(models.BackupRunStatusSuccess, liveTorrents), "backup_list_missing", "no saved torrent list"},
	}
	for _, tt := range refused {
		for _, mode := range []string{"incremental", "overwrite", "complete"} {
			for _, request := range []struct{ name, path, body string }{
				{"preview", tt.path + "/preview", `{"mode":"` + mode + `"}`},
				{"dry run", tt.path, `{"mode":"` + mode + `","dryRun":true}`},
				{"restore", tt.path, `{"mode":"` + mode + `"}`},
			} {
				t.Run(tt.name+"/"+mode+"/"+request.name, func(t *testing.T) {
					status, body := rig.sendBody(t, http.MethodPost, request.path, "", cookie, request.body)
					require.Equal(t, http.StatusConflict, status, body)
					var answer struct {
						Error string `json:"error"`
						Code  string `json:"code"`
					}
					require.NoError(t, json.Unmarshal([]byte(body), &answer))
					require.Equal(t, tt.code, answer.Code)
					require.Contains(t, answer.Error, tt.says)
				})
			}
		}
	}
	require.Empty(t, stub.WriteLog())
	for _, hash := range hashes {
		require.True(t, stub.Has(hash))
	}

	empty := backup(models.BackupRunStatusSuccess, 0)
	status, body := rig.sendBody(t, http.MethodPost, empty+"/preview", "", cookie, `{"mode":"complete"}`)
	require.Equal(t, http.StatusOK, status, body)
	require.Equal(t, liveTorrents, strings.Count(body, `"0000000000000000`))
	status, body = rig.sendBody(t, http.MethodPost, empty, "", cookie, `{"mode":"complete"}`)
	require.Equal(t, http.StatusOK, status, body)
	require.ElementsMatch(t, []string{"torrents/removeCategories", "torrents/delete"}, stub.WriteLog())
	for _, hash := range hashes {
		require.False(t, stub.Has(hash))
	}
}
