// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/klauspost/compress/zstd"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/backups"
	"github.com/autobrr/qui/internal/models"
)

const countersBody = `{"version":1,"torrents":[` +
	`{"hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","uploadedBytes":2199023255552,"downloadedBytes":100,"activeSeconds":34560050,"seedingSeconds":34560000,"addedAt":1700000000,"completedAt":1700000100,"lastSeenCompleteAt":1700000200,"lastActivityAt":1700000300},` +
	`{"hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","uploadedBytes":0,"downloadedBytes":0,"activeSeconds":0,"seedingSeconds":0,"addedAt":1700000000,"completedAt":null,"lastSeenCompleteAt":null,"lastActivityAt":0}]}`

func compressCounters(t *testing.T, body string) []byte {
	t.Helper()
	zw, err := zstd.NewWriter(nil)
	require.NoError(t, err)
	return zw.EncodeAll([]byte(body), nil)
}

func readCounters(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	require.NoError(t, err)
	zr, err := zstd.NewReader(bytes.NewReader(data))
	require.NoError(t, err)
	defer zr.Close()
	body, err := io.ReadAll(zr)
	require.NoError(t, err)
	return string(body)
}

func countersManifest(state string) []byte {
	manifest := `{"instanceId":1,"kind":"manual","generatedAt":"2026-01-02T03:04:05Z","torrentCount":2,"items":[` +
		`{"hash":"` + strings.Repeat("A", 40) + `","name":"Example A","sizeBytes":1,"archivePath":"a.torrent","torrentBlob":"backups/torrents/a.torrent"},` +
		`{"hash":"` + strings.Repeat("b", 40) + `","name":"Example B","sizeBytes":1,"archivePath":"b.torrent","torrentBlob":"backups/torrents/b.torrent"}]`
	if state != "" {
		manifest += `,"lifetimeCounters":{"state":"` + state + `","sizeBytes":1}`
	}
	return []byte(manifest + "}")
}

func countersArchive(t *testing.T, state string, counters ...[]byte) []byte {
	t.Helper()
	torrent := []byte("d4:infod4:name" + strings.Repeat("x", 60) + "ee")
	entries := []archiveEntry{{"manifest.json", countersManifest(state)}, {"a.torrent", torrent}, {"b.torrent", torrent}}
	for _, body := range counters {
		entries = append(entries, archiveEntry{backups.LifetimeCountersFileName, body})
	}
	data, err := os.ReadFile(buildTestZip(t, entries))
	require.NoError(t, err)
	return data
}

type importRig struct {
	handler    *BackupsHandler
	instanceID int
}

func newImportRig(t *testing.T) importRig {
	t.Helper()
	handler, db, _ := setupTestBackupHandler(t)
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "fresh", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	return importRig{handler, instance.ID}
}

func (r importRig) importFile(t *testing.T, filename string, data []byte) *models.BackupRun {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("archive", filename)
	require.NoError(t, err)
	_, err = part.Write(data)
	require.NoError(t, err)
	require.NoError(t, form.Close())

	req := newRequestWithParams(http.MethodPost, "/", map[string]string{"instanceID": strconv.Itoa(r.instanceID)})
	req.Body = io.NopCloser(&body)
	req.Header.Set("Content-Type", form.FormDataContentType())
	rec := httptest.NewRecorder()
	r.handler.ImportManifest(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var created models.BackupRun
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &created))

	run, err := r.handler.service.GetRun(t.Context(), created.ID)
	require.NoError(t, err)
	require.Equal(t, created.LifetimeCounters, run.LifetimeCounters)
	require.Equal(t, 2, run.TorrentCount)
	return run
}

func (r importRig) download(t *testing.T, run *models.BackupRun, format string) []byte {
	t.Helper()
	rec := httptest.NewRecorder()
	r.handler.DownloadRun(rec, newRequestWithParamsAndQuery(http.MethodGet, "/",
		map[string]string{"instanceID": strconv.Itoa(r.instanceID), "runID": strconv.FormatInt(run.ID, 10)}, map[string]string{"format": format}))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	return rec.Body.Bytes()
}

func TestLifetimeCountersSurviveImportAndExportInEachFormat(t *testing.T) {
	source := newImportRig(t)
	run := source.importFile(t, "backup.zip", countersArchive(t, "available", compressCounters(t, countersBody)))

	for _, format := range []string{"zip", "tar", "tar.gz", "tar.zst", "tar.br", "tar.xz"} {
		t.Run(format, func(t *testing.T) {
			target := newImportRig(t)
			target.importFile(t, "legacy.zip", countersArchive(t, ""))
			imported := target.importFile(t, "backup."+format, source.download(t, run, format))

			require.NotEqual(t, run.ID, imported.ID)
			require.Equal(t, models.LifetimeCountersAvailable, imported.LifetimeCounters.State)
			require.JSONEq(t, countersBody, readCounters(t, target.handler.service.ResolveBackupPath(imported.LifetimeCountersPath)))
		})
	}
}

func TestImportWithoutUsableLifetimeCountersKeepsTheTorrents(t *testing.T) {
	good := compressCounters(t, countersBody)
	unavailable := &models.LifetimeCounters{State: models.LifetimeCountersUnavailable}
	tests := []struct {
		name     string
		filename string
		data     []byte
		want     *models.LifetimeCounters
	}{
		{"older archive", "backup.zip", countersArchive(t, ""), nil},
		{"standalone manifest", "manifest.json", countersManifest("available"), nil},
		{"counters failed at the source", "backup.zip", countersArchive(t, "unavailable"), unavailable},
		{"expected file is missing", "backup.zip", countersArchive(t, "available"), unavailable},
		{"damaged file", "backup.zip", countersArchive(t, "available", good[:len(good)/2]), unavailable},
		{"unknown version", "backup.zip", countersArchive(t, "available", compressCounters(t, strings.Replace(countersBody, `"version":1`, `"version":2`, 1))), unavailable},
		{"another torrent", "backup.zip", countersArchive(t, "available", compressCounters(t, strings.ReplaceAll(countersBody, "b", "c"))), unavailable},
		{"file listed twice", "backup.zip", countersArchive(t, "available", good, good), unavailable},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rig := newImportRig(t)
			run := rig.importFile(t, tc.filename, tc.data)
			require.Equal(t, tc.want, run.LifetimeCounters)
			require.Empty(t, run.LifetimeCountersPath)
		})
	}
}
