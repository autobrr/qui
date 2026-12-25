// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/klauspost/compress/zstd"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/backups"
	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/activity"
)

const countersBody = `{"version":1,"torrents":[` +
	`{"hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","uploadedBytes":2199023255552,"downloadedBytes":100,"activeSeconds":34560050,"seedingSeconds":34560000,"addedAt":1700000000,"completedAt":1700000100,"lastSeenCompleteAt":1700000200,"lastActivityAt":1700000300},` +
	`{"hash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","uploadedBytes":0,"downloadedBytes":0,"activeSeconds":0,"seedingSeconds":0,"addedAt":1700000000,"completedAt":null,"lastSeenCompleteAt":null,"lastActivityAt":0}]}`

var testTorrent = []byte("d4:infod4:name" + strings.Repeat("x", 60) + "ee")

func compressCounters(t *testing.T, body string) []byte {
	t.Helper()
	zw, err := zstd.NewWriter(nil)
	require.NoError(t, err)
	return zw.EncodeAll([]byte(body), nil)
}

func decompressCounters(t *testing.T, data []byte) string {
	t.Helper()
	zr, err := zstd.NewReader(bytes.NewReader(data))
	require.NoError(t, err)
	defer zr.Close()
	body, err := io.ReadAll(zr)
	require.NoError(t, err)
	return string(body)
}

func zipEntries(t *testing.T, data []byte) map[string][]byte {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	require.NoError(t, err)
	entries := make(map[string][]byte, len(zr.File))
	for _, file := range zr.File {
		rc, err := file.Open()
		require.NoError(t, err)
		entries[file.Name], err = io.ReadAll(rc)
		require.NoError(t, err)
		require.NoError(t, rc.Close())
	}
	return entries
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
	return archiveOf(t, countersManifest(state), counters...)
}

func archiveOf(t *testing.T, manifest []byte, counters ...[]byte) []byte {
	t.Helper()
	entries := make([]archiveEntry, 0, 3+len(counters))
	entries = append(entries, archiveEntry{"manifest.json", manifest}, archiveEntry{"a.torrent", testTorrent}, archiveEntry{"b.torrent", testTorrent})
	for _, body := range counters {
		entries = append(entries, archiveEntry{backups.LifetimeCountersFileName, body})
	}
	data, err := os.ReadFile(buildTestZip(t, entries))
	require.NoError(t, err)
	return data
}

type finishedRuns struct {
	service *backups.Service
	seen    []*models.LifetimeCounters
}

func (f *finishedRuns) Publish(event activity.Event) {
	runID, err := strconv.ParseInt(event.ResourceID, 10, 64)
	if err != nil {
		return
	}
	if run, err := f.service.GetRun(context.Background(), runID); err == nil && run.Status == models.BackupRunStatusSuccess {
		f.seen = append(f.seen, run.LifetimeCounters)
	}
}

func TestImportedRunHasItsLifetimeCountersWhenItSucceeds(t *testing.T) {
	rig := newImportRig(t)
	finished := &finishedRuns{service: rig.handler.service}
	rig.handler.service.SetActivityPublisher(finished)

	run := rig.importFile(t, "backup.zip", countersArchive(t, "available", compressCounters(t, countersBody)))

	require.Equal(t, []*models.LifetimeCounters{run.LifetimeCounters}, finished.seen)
	require.Equal(t, models.LifetimeCountersAvailable, run.LifetimeCounters.State)
}

type importRig struct {
	handler    *BackupsHandler
	instanceID int
	db         *database.DB
}

func newImportRig(t *testing.T) importRig {
	t.Helper()
	handler, db, _ := setupTestBackupHandler(t)
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instances.Create(t.Context(), "fresh", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	t.Cleanup(handler.service.Stop)
	return importRig{handler, instance.ID, db}
}

func (r importRig) postImport(t *testing.T, filename string, data []byte) *httptest.ResponseRecorder {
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
	return rec
}

func (r importRig) importFile(t *testing.T, filename string, data []byte) *models.BackupRun {
	t.Helper()
	rec := r.postImport(t, filename, data)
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
			target.importFile(t, "manifest.json", countersManifest(""))
			imported := target.importFile(t, "backup."+format, source.download(t, run, format))

			require.NotEqual(t, run.ID, imported.ID)
			require.Equal(t, models.LifetimeCountersAvailable, imported.LifetimeCounters.State)
			reexported := zipEntries(t, target.download(t, imported, "zip"))
			require.JSONEq(t, countersBody, decompressCounters(t, reexported[backups.LifetimeCountersFileName]))
			require.Equal(t, testTorrent, reexported["a.torrent"])
			require.Equal(t, testTorrent, reexported["b.torrent"])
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
		{"torrent with a malformed hash", "backup.zip", archiveOf(t, bytes.Replace(countersManifest("available"), []byte(strings.Repeat("b", 40)), []byte("bbbb"), 1), compressCounters(t, countersBody[:strings.LastIndex(countersBody, `,{"hash"`)]+"]}")), unavailable},
		{"file listed twice", "backup.zip", countersArchive(t, "available", good, good), unavailable},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rig := newImportRig(t)
			run := rig.importFile(t, tc.filename, tc.data)
			require.Equal(t, tc.want, run.LifetimeCounters)
			require.Empty(t, run.LifetimeCountersPath)
			if filepath.Ext(tc.filename) == ".zip" {
				entries := zipEntries(t, rig.download(t, run, "zip"))
				require.Equal(t, testTorrent, entries["a.torrent"])
				require.Equal(t, testTorrent, entries["b.torrent"])
				require.NotContains(t, entries, backups.LifetimeCountersFileName)
			}
		})
	}
}

func TestImportFailsWhenItsRunCannotBeSaved(t *testing.T) {
	tests := []struct {
		name     string
		filename string
		data     []byte
	}{
		{"complete archive", "backup.zip", countersArchive(t, "available", compressCounters(t, countersBody))},
		{"torrent files still to download", "manifest.json", countersManifest("available")},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rig := newImportRig(t)
			_, err := rig.db.ExecContext(t.Context(), `CREATE TRIGGER block_first_update BEFORE UPDATE ON instance_backup_runs WHEN NEW.torrent_count > 0 BEGIN SELECT RAISE(ABORT, 'blocked'); END`)
			require.NoError(t, err)

			require.Equal(t, http.StatusInternalServerError, rig.postImport(t, tc.filename, tc.data).Code)

			rig.handler.service.Stop()
			runs, err := rig.handler.service.ListRuns(t.Context(), rig.instanceID, 10, 0)
			require.NoError(t, err)
			require.Len(t, runs, 1)
			require.Equal(t, models.BackupRunStatusFailed, runs[0].Status)
		})
	}
}
