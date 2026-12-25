// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/andybalholm/brotli"
	"github.com/go-chi/chi/v5"
	"github.com/klauspost/compress/zstd"
	"github.com/rs/zerolog/log"
	"github.com/ulikunitz/xz"

	"github.com/autobrr/qui/internal/backups"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/torrentname"
)

type ExtractedArchive struct {
	TempDir      string
	ManifestPath string
	TorrentPaths map[string]string

	LifetimeCountersPath string
}

func (e *ExtractedArchive) Close() error {
	if e.TempDir != "" {
		return os.RemoveAll(e.TempDir)
	}
	return nil
}

type streamingExtractor struct {
	suffixes      []string
	extractToDisk func(archivePath string) (*ExtractedArchive, error)
}

var streamingExtractors = []streamingExtractor{
	{suffixes: []string{".json"}},
	{suffixes: []string{".zip"}, extractToDisk: extractZipToDisk},
	{suffixes: []string{".tar.gz", ".tgz"}, extractToDisk: extractTarGzToDisk},
	{suffixes: []string{".tar.zst"}, extractToDisk: extractTarZstToDisk},
	{suffixes: []string{".tar.br"}, extractToDisk: extractTarBrToDisk},
	{suffixes: []string{".tar.xz"}, extractToDisk: extractTarXzToDisk},
	{suffixes: []string{".tar"}, extractToDisk: extractTarToDisk},
}

func findStreamingExtractor(filename string) *streamingExtractor {
	filename = strings.ToLower(filename)
	for i := range streamingExtractors {
		for _, suffix := range streamingExtractors[i].suffixes {
			if strings.HasSuffix(filename, suffix) {
				return &streamingExtractors[i]
			}
		}
	}
	return nil
}

func isPlainExtension(ext string) bool {
	if len(ext) < 2 || ext[0] != '.' {
		return false
	}
	for _, r := range ext[1:] {
		if (r < 'a' || r > 'z') && (r < 'A' || r > 'Z') && (r < '0' || r > '9') {
			return false
		}
	}
	return true
}

func saveUploadToTemp(src io.Reader, filename string) (string, error) {
	ext := filepath.Ext(filename)
	if !isPlainExtension(ext) {
		ext = ".tmp"
	}

	tmpFile, err := os.CreateTemp("", "qui-import-*"+ext)
	if err != nil {
		return "", fmt.Errorf("create temp file: %w", err)
	}

	if _, err := io.Copy(tmpFile, src); err != nil {
		tmpFile.Close()
		os.Remove(tmpFile.Name())
		return "", fmt.Errorf("copy to temp: %w", err)
	}

	if err := tmpFile.Close(); err != nil {
		os.Remove(tmpFile.Name())
		return "", fmt.Errorf("close temp: %w", err)
	}

	return tmpFile.Name(), nil
}

func copyStreamToFile(src io.Reader, destPath string) error {
	if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
		return fmt.Errorf("create directory: %w", err)
	}

	f, err := os.OpenFile(destPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("create file: %w", err)
	}
	defer f.Close()

	if _, err := io.Copy(f, src); err != nil {
		return fmt.Errorf("copy data: %w", err)
	}

	return nil
}

type BackupsHandler struct {
	service *backups.Service
}

func NewBackupsHandler(service *backups.Service) *BackupsHandler {
	return &BackupsHandler{service: service}
}

type backupSettingsRequest struct {
	Enabled           bool `json:"enabled"`
	HourlyEnabled     bool `json:"hourlyEnabled"`
	DailyEnabled      bool `json:"dailyEnabled"`
	WeeklyEnabled     bool `json:"weeklyEnabled"`
	MonthlyEnabled    bool `json:"monthlyEnabled"`
	KeepHourly        int  `json:"keepHourly"`
	KeepDaily         int  `json:"keepDaily"`
	KeepWeekly        int  `json:"keepWeekly"`
	KeepMonthly       int  `json:"keepMonthly"`
	IncludeCategories bool `json:"includeCategories"`
	IncludeTags       bool `json:"includeTags"`
	IncludeSavePaths  bool `json:"includeSavePaths"`
}

func (h *BackupsHandler) GetSettings(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	settings, err := h.service.GetSettings(r.Context(), instanceID)
	if err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to load backup settings")
		return
	}

	RespondJSON(w, r, http.StatusOK, settings)
}

func (h *BackupsHandler) UpdateSettings(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	var req backupSettingsRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	settings := &models.BackupSettings{
		InstanceID:        instanceID,
		Enabled:           req.Enabled,
		HourlyEnabled:     req.HourlyEnabled,
		DailyEnabled:      req.DailyEnabled,
		WeeklyEnabled:     req.WeeklyEnabled,
		MonthlyEnabled:    req.MonthlyEnabled,
		KeepHourly:        req.KeepHourly,
		KeepDaily:         req.KeepDaily,
		KeepWeekly:        req.KeepWeekly,
		KeepMonthly:       req.KeepMonthly,
		IncludeCategories: req.IncludeCategories,
		IncludeTags:       req.IncludeTags,
		IncludeSavePaths:  req.IncludeSavePaths,
	}

	if err := h.service.UpdateSettings(r.Context(), settings); err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to update backup settings")
		return
	}

	updated, err := h.service.GetSettings(r.Context(), instanceID)
	if err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to load backup settings")
		return
	}

	RespondJSON(w, r, http.StatusOK, updated)
}

type triggerBackupRequest struct {
	Kind        string `json:"kind"`
	RequestedBy string `json:"requestedBy"`
}

type restoreRequest struct {
	Mode               string   `json:"mode"`
	DryRun             bool     `json:"dryRun"`
	ExcludeHashes      []string `json:"excludeHashes"`
	StartPaused        *bool    `json:"startPaused"`
	SkipHashCheck      *bool    `json:"skipHashCheck"`
	AutoResumeVerified *bool    `json:"autoResumeVerified"`
}

func (h *BackupsHandler) TriggerBackup(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	var req triggerBackupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && err != io.EOF {
		RespondError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	kind := models.BackupRunKindManual
	if req.Kind != "" {
		switch req.Kind {
		case string(models.BackupRunKindManual):
			kind = models.BackupRunKindManual
		case string(models.BackupRunKindHourly):
			kind = models.BackupRunKindHourly
		case string(models.BackupRunKindDaily):
			kind = models.BackupRunKindDaily
		case string(models.BackupRunKindWeekly):
			kind = models.BackupRunKindWeekly
		case string(models.BackupRunKindMonthly):
			kind = models.BackupRunKindMonthly
		default:
			RespondError(w, http.StatusBadRequest, "Unsupported backup kind")
			return
		}
	}

	requestedBy := strings.TrimSpace(req.RequestedBy)
	if requestedBy == "" {
		requestedBy = "api"
	}

	run, err := h.service.QueueRun(r.Context(), instanceID, kind, requestedBy)
	if err != nil {
		if errors.Is(err, backups.ErrInstanceBusy) {
			RespondError(w, http.StatusConflict, "Backup already running for this instance")
			return
		}
		RespondError(w, http.StatusInternalServerError, "Failed to queue backup run")
		return
	}

	RespondJSON(w, r, http.StatusAccepted, run)
}

type backupRunWithProgress struct {
	*models.BackupRun
	ProgressCurrent    int     `json:"progressCurrent"`
	ProgressTotal      int     `json:"progressTotal"`
	ProgressPercentage float64 `json:"progressPercentage"`
}

type backupRunsResponse struct {
	Runs    []*backupRunWithProgress `json:"runs"`
	HasMore bool                     `json:"hasMore"`
	Total   int                      `json:"total"`
	Restore *backups.RestoreProgress `json:"restore,omitzero"`
}

func (h *BackupsHandler) ListRuns(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	limit := 25
	offset := 0

	if v := r.URL.Query().Get("limit"); v != "" {
		if parsed, err := strconv.Atoi(v); err == nil && parsed > 0 && parsed <= 100 {
			limit = parsed
		}
	}
	if v := r.URL.Query().Get("offset"); v != "" {
		if parsed, err := strconv.Atoi(v); err == nil && parsed >= 0 {
			offset = parsed
		}
	}

	requestedLimit := limit
	effectiveLimit := requestedLimit + 1

	runs, err := h.service.ListRuns(r.Context(), instanceID, effectiveLimit, offset)
	if err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to list backup runs")
		return
	}

	hasMore := len(runs) > requestedLimit
	if hasMore {
		runs = runs[:requestedLimit]
	}

	total, err := h.service.CountRuns(r.Context(), instanceID)
	if err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to count backup runs")
		return
	}

	runsWithProgress := make([]*backupRunWithProgress, len(runs))
	for i, run := range runs {
		runWithProgress := &backupRunWithProgress{BackupRun: run}
		if run.Status == models.BackupRunStatusRunning {
			if progress := h.service.GetProgress(run.ID); progress != nil {
				runWithProgress.ProgressCurrent = progress.Current
				runWithProgress.ProgressTotal = progress.Total
				runWithProgress.ProgressPercentage = progress.Percentage
			}
		}
		runsWithProgress[i] = runWithProgress
	}

	response := &backupRunsResponse{
		Runs:    runsWithProgress,
		HasMore: hasMore,
		Total:   total,
		Restore: h.service.RestoreProgress(instanceID),
	}

	RespondJSON(w, r, http.StatusOK, response)
}

func (h *BackupsHandler) GetManifest(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	runID, err := strconv.ParseInt(chi.URLParam(r, "runID"), 10, 64)
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid run ID")
		return
	}

	run, err := h.service.GetRun(r.Context(), runID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			RespondError(w, http.StatusNotFound, "Backup run not found")
			return
		}
		RespondError(w, http.StatusInternalServerError, "Failed to load backup run")
		return
	}

	if run.InstanceID != instanceID {
		RespondError(w, http.StatusNotFound, "Backup run not found")
		return
	}

	manifest, err := h.service.LoadManifest(r.Context(), runID)
	if err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to load manifest")
		return
	}

	RespondJSON(w, r, http.StatusOK, manifest)
}

func (h *BackupsHandler) DownloadRun(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	runID, err := strconv.ParseInt(chi.URLParam(r, "runID"), 10, 64)
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid run ID")
		return
	}

	run, err := h.service.GetRun(r.Context(), runID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			RespondError(w, http.StatusNotFound, "Backup run not found")
			return
		}
		RespondError(w, http.StatusInternalServerError, "Failed to load backup run")
		return
	}

	if run.InstanceID != instanceID {
		RespondError(w, http.StatusNotFound, "Backup run not found")
		return
	}

	if run.Status != models.BackupRunStatusSuccess {
		RespondError(w, http.StatusNotFound, "Backup not available")
		return
	}

	archive, err := h.service.LoadArchive(r.Context(), run)
	if err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to load backup manifest")
		return
	}

	format, err := backups.ParseArchiveFormat(r.URL.Query().Get("format"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Unsupported format. Supported: zip, tar.gz, tar.zst, tar.br, tar.xz, tar")
		return
	}

	filename := fmt.Sprintf("qui-backup_instance-%d_%s_%s.%s", instanceID, strings.ToLower(string(run.Kind)), run.RequestedAt.Format("2006-01-02_15-04-05"), format.Extension())
	w.Header().Set("Content-Type", format.ContentType())
	w.Header().Set("Content-Disposition", "attachment; filename=\""+filename+"\"")

	if err := archive.Write(w, format); err != nil {
		log.Error().Err(err).Int64("runID", runID).Str("format", string(format)).Msg("Failed to stream backup archive")
	}
}

func (h *BackupsHandler) ImportManifest(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	if err := r.ParseMultipartForm(32 << 20); err != nil { //nolint:gosec // G120: the uploader is the authenticated single user restoring their own backup; memory is bounded and the rest spools to disk
		RespondError(w, http.StatusBadRequest, "Failed to parse multipart form")
		return
	}

	var manifestData []byte
	var torrentPaths map[string]string
	var countersPath string

	if archiveFile, archiveHeader, err := r.FormFile("archive"); err == nil {
		defer archiveFile.Close()

		extractor := findStreamingExtractor(archiveHeader.Filename)
		if extractor == nil {
			RespondError(w, http.StatusBadRequest, "Unsupported format. Use .json (manifest-only), .zip, .tar.gz, .tar.zst, .tar.br, .tar.xz, or .tar")
			return
		}

		if extractor.extractToDisk == nil {
			manifestData, err = io.ReadAll(archiveFile)
			if err != nil {
				RespondError(w, http.StatusInternalServerError, "Failed to read manifest file")
				return
			}
		} else {
			archivePath, err := saveUploadToTemp(archiveFile, archiveHeader.Filename)
			if err != nil {
				RespondError(w, http.StatusInternalServerError, fmt.Sprintf("Failed to save archive: %v", err))
				return
			}
			defer os.Remove(archivePath)

			extracted, err := extractor.extractToDisk(archivePath)
			if err != nil {
				RespondError(w, http.StatusBadRequest, fmt.Sprintf("Failed to extract archive: %v", err))
				return
			}
			defer extracted.Close()

			manifestData, err = os.ReadFile(extracted.ManifestPath)
			if err != nil {
				RespondError(w, http.StatusBadRequest, "Failed to read manifest from archive")
				return
			}

			torrentPaths = extracted.TorrentPaths
			countersPath = extracted.LifetimeCountersPath
		}
	} else {
		file, _, err := r.FormFile("manifest")
		if err != nil {
			RespondError(w, http.StatusBadRequest, "Either 'archive' (zip/tar.gz) or 'manifest' file is required")
			return
		}
		defer file.Close()

		manifestData, err = io.ReadAll(file)
		if err != nil {
			RespondError(w, http.StatusInternalServerError, "Failed to read manifest file")
			return
		}
	}

	requestedBy := "api-import"
	if user := r.Context().Value("user"); user != nil {
		requestedBy = "user"
	}

	run, err := h.service.ImportManifestFromDir(r.Context(), instanceID, manifestData, requestedBy, torrentPaths, countersPath)
	if err != nil {
		RespondError(w, http.StatusInternalServerError, fmt.Sprintf("Failed to import manifest: %v", err))
		return
	}

	RespondJSON(w, r, http.StatusCreated, run)
}

func archiveEntryBaseName(name string) string {
	return strings.ToLower(path.Base(strings.ReplaceAll(name, `\`, "/")))
}

func safeArchiveEntryPath(name string) string {
	raw := strings.ReplaceAll(strings.TrimSpace(name), `\`, "/")
	if slices.Contains(strings.Split(raw, "/"), "..") {
		return ""
	}

	slash := path.Clean(raw)
	if slash == "." || strings.HasPrefix(slash, "/") || (len(slash) >= 2 && slash[1] == ':') {
		return ""
	}

	return filepath.FromSlash(slash)
}

func extractZipToDisk(archivePath string) (*ExtractedArchive, error) {
	archiveFile, err := os.Open(archivePath)
	if err != nil {
		return nil, fmt.Errorf("open archive: %w", err)
	}
	defer archiveFile.Close()

	info, err := archiveFile.Stat()
	if err != nil {
		return nil, fmt.Errorf("stat archive: %w", err)
	}

	reader, err := zip.NewReader(archiveFile, info.Size())
	if err != nil {
		return nil, fmt.Errorf("open zip: %w", err)
	}

	extraction, err := newArchiveExtraction()
	if err != nil {
		return nil, err
	}

	for _, file := range reader.File {
		if file.FileInfo().IsDir() {
			continue
		}
		if err := extraction.extractZipEntry(file); err != nil {
			extraction.cleanup()
			return nil, err
		}
	}

	return extraction.finish()
}

type archiveExtraction struct {
	result  *ExtractedArchive
	claimed map[string]string
}

func newArchiveExtraction() (*archiveExtraction, error) {
	tempDir, err := os.MkdirTemp("", "qui-extract-*")
	if err != nil {
		return nil, fmt.Errorf("create temp dir: %w", err)
	}

	return &archiveExtraction{
		result: &ExtractedArchive{
			TempDir:      tempDir,
			TorrentPaths: make(map[string]string),
		},
		claimed: make(map[string]string),
	}, nil
}

func (x *archiveExtraction) cleanup() {
	os.RemoveAll(x.result.TempDir)
}

func (x *archiveExtraction) finish() (*ExtractedArchive, error) {
	if x.result.ManifestPath == "" {
		x.cleanup()
		return nil, errors.New("manifest.json not found in archive")
	}
	return x.result, nil
}

func (x *archiveExtraction) extractManifest(write func(destPath string) error) error {
	if x.result.ManifestPath != "" {
		return errors.New("archive carries more than one manifest.json")
	}
	destPath := filepath.Join(x.result.TempDir, "manifest.json")
	if err := write(destPath); err != nil {
		return fmt.Errorf("extract manifest: %w", err)
	}
	x.result.ManifestPath = destPath
	return nil
}

func (x *archiveExtraction) extractLifetimeCounters(write func(destPath string) error) {
	destPath := filepath.Join(x.result.TempDir, backups.LifetimeCountersFileName)
	if err := write(destPath); err != nil {
		log.Warn().Err(err).Msg("Failed to extract the lifetime counters of an imported archive")
		x.result.LifetimeCountersPath = ""
		return
	}
	x.result.LifetimeCountersPath = destPath
}

func (x *archiveExtraction) claimTorrentPath(name string) (string, error) {
	safePath := safeArchiveEntryPath(name)
	if safePath == "" {
		log.Warn().Str("entry", name).Msg("Skipping archive entry that resolves outside the extraction directory")
		return "", nil
	}
	destPath := filepath.Join(x.result.TempDir, "torrents", safePath)
	claim := strings.ToLower(destPath)
	if previous, ok := x.claimed[claim]; ok {
		return "", fmt.Errorf("archive entries %q and %q extract to the same path", previous, name)
	}
	x.claimed[claim] = name
	return destPath, nil
}

func (x *archiveExtraction) extractTorrent(name, destPath string, write func(destPath string) error) error {
	if err := write(destPath); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return fmt.Errorf("archive entry %q extracts onto a path another entry already wrote", name)
		}
		return fmt.Errorf("extract %s: %w", name, err)
	}
	x.result.TorrentPaths[name] = destPath
	return nil
}

func (x *archiveExtraction) extractZipEntry(file *zip.File) error {
	write := func(destPath string) error { return extractZipFileToDisk(file, destPath) }

	baseName := archiveEntryBaseName(file.Name)
	if baseName == "manifest.json" {
		return x.extractManifest(write)
	}
	if baseName == backups.LifetimeCountersFileName {
		x.extractLifetimeCounters(write)
		return nil
	}
	if !strings.HasSuffix(baseName, ".torrent") {
		return nil
	}

	destPath, err := x.claimTorrentPath(file.Name)
	if err != nil || destPath == "" {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
		return fmt.Errorf("create dir: %w", err)
	}
	return x.extractTorrent(file.Name, destPath, write)
}

func (x *archiveExtraction) extractTarEntry(name string, src io.Reader) error {
	write := func(destPath string) error { return copyStreamToFile(src, destPath) }

	baseName := archiveEntryBaseName(name)
	if baseName == "manifest.json" {
		return x.extractManifest(write)
	}
	if baseName == backups.LifetimeCountersFileName {
		x.extractLifetimeCounters(write)
		return nil
	}
	if !strings.HasSuffix(baseName, ".torrent") {
		_, _ = io.Copy(io.Discard, src)
		return nil
	}

	destPath, err := x.claimTorrentPath(name)
	if err != nil {
		return err
	}
	if destPath == "" {
		_, _ = io.Copy(io.Discard, src)
		return nil
	}
	return x.extractTorrent(name, destPath, write)
}

func extractZipFileToDisk(zf *zip.File, destPath string) error {
	rc, err := zf.Open()
	if err != nil {
		return err
	}
	defer rc.Close()

	if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
		return err
	}

	destFile, err := os.OpenFile(destPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	defer destFile.Close()

	_, err = io.Copy(destFile, rc) //nolint:gosec // G110: the archive is one the authenticated user uploaded to restore their own backup
	return err
}

func extractTarGzToDisk(archivePath string) (*ExtractedArchive, error) {
	f, err := os.Open(archivePath)
	if err != nil {
		return nil, fmt.Errorf("open archive: %w", err)
	}
	defer f.Close()

	gzReader, err := gzip.NewReader(f)
	if err != nil {
		return nil, fmt.Errorf("open gzip: %w", err)
	}
	defer gzReader.Close()

	return extractTarReaderToDisk(gzReader)
}

func extractTarToDisk(archivePath string) (*ExtractedArchive, error) {
	f, err := os.Open(archivePath)
	if err != nil {
		return nil, fmt.Errorf("open archive: %w", err)
	}
	defer f.Close()

	return extractTarReaderToDisk(f)
}

func extractTarZstToDisk(archivePath string) (*ExtractedArchive, error) {
	f, err := os.Open(archivePath)
	if err != nil {
		return nil, fmt.Errorf("open archive: %w", err)
	}
	defer f.Close()

	zstReader, err := zstd.NewReader(f)
	if err != nil {
		return nil, fmt.Errorf("open zstd: %w", err)
	}
	defer zstReader.Close()

	return extractTarReaderToDisk(zstReader)
}

func extractTarBrToDisk(archivePath string) (*ExtractedArchive, error) {
	f, err := os.Open(archivePath)
	if err != nil {
		return nil, fmt.Errorf("open archive: %w", err)
	}
	defer f.Close()

	brReader := brotli.NewReader(f)
	return extractTarReaderToDisk(brReader)
}

func extractTarXzToDisk(archivePath string) (*ExtractedArchive, error) {
	f, err := os.Open(archivePath)
	if err != nil {
		return nil, fmt.Errorf("open archive: %w", err)
	}
	defer f.Close()

	xzReader, err := xz.NewReader(f)
	if err != nil {
		return nil, fmt.Errorf("open xz: %w", err)
	}

	return extractTarReaderToDisk(xzReader)
}

func extractTarReaderToDisk(r io.Reader) (*ExtractedArchive, error) {
	extraction, err := newArchiveExtraction()
	if err != nil {
		return nil, err
	}

	tarReader := tar.NewReader(r)
	for {
		header, err := tarReader.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			extraction.cleanup()
			return nil, fmt.Errorf("read tar: %w", err)
		}

		if header.Typeflag != tar.TypeReg {
			continue
		}
		if err := extraction.extractTarEntry(header.Name, tarReader); err != nil {
			extraction.cleanup()
			return nil, err
		}
	}

	return extraction.finish()
}

func (h *BackupsHandler) DownloadTorrentBlob(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	runID, err := strconv.ParseInt(chi.URLParam(r, "runID"), 10, 64)
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid run ID")
		return
	}

	torrentHash := strings.TrimSpace(chi.URLParam(r, "torrentHash"))
	if torrentHash == "" {
		RespondError(w, http.StatusBadRequest, "Invalid torrent hash")
		return
	}

	run, err := h.service.GetRun(r.Context(), runID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			RespondError(w, http.StatusNotFound, "Backup run not found")
			return
		}
		RespondError(w, http.StatusInternalServerError, "Failed to load backup run")
		return
	}

	if run.InstanceID != instanceID {
		RespondError(w, http.StatusNotFound, "Backup run not found")
		return
	}

	item, err := h.service.GetItem(r.Context(), runID, torrentHash)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			RespondError(w, http.StatusNotFound, "Torrent not found in backup")
			return
		}
		RespondError(w, http.StatusInternalServerError, "Failed to load backup item")
		return
	}

	if item.TorrentBlobPath == nil || strings.TrimSpace(*item.TorrentBlobPath) == "" {
		RespondError(w, http.StatusNotFound, "Cached torrent unavailable")
		return
	}

	absTarget := h.service.ResolveBackupPath(*item.TorrentBlobPath)
	if absTarget == "" {
		RespondError(w, http.StatusNotFound, "Cached torrent unavailable")
		return
	}

	file, err := os.Open(absTarget) //nolint:gosec // G703: backupRelPath rejects escapes before the path resolves under the backup root
	if err != nil {
		if os.IsNotExist(err) {
			RespondError(w, http.StatusNotFound, "Cached torrent file missing")
			return
		}
		RespondError(w, http.StatusInternalServerError, "Failed to open torrent file")
		return
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to inspect torrent file")
		return
	}

	filename := ""
	if item.ArchiveRelPath != nil && strings.TrimSpace(*item.ArchiveRelPath) != "" {
		filename = filepath.Base(filepath.ToSlash(*item.ArchiveRelPath))
	}
	if filename == "" {
		filename = torrentname.SanitizeExportFilename(item.Name, item.TorrentHash, "", item.TorrentHash)
	}

	w.Header().Set("Content-Type", "application/x-bittorrent")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s\"", filename))
	http.ServeContent(w, r, filename, info.ModTime(), file)
}

func (h *BackupsHandler) DeleteRun(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	runID, err := strconv.ParseInt(chi.URLParam(r, "runID"), 10, 64)
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid run ID")
		return
	}

	run, err := h.service.GetRun(r.Context(), runID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			RespondError(w, http.StatusNotFound, "Backup run not found")
			return
		}
		RespondError(w, http.StatusInternalServerError, "Failed to load backup run")
		return
	}

	if run.InstanceID != instanceID {
		RespondError(w, http.StatusNotFound, "Backup run not found")
		return
	}

	if err := h.service.DeleteRun(r.Context(), runID); err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to delete backup run")
		return
	}

	RespondJSON(w, r, http.StatusOK, map[string]bool{"deleted": true})
}

func (h *BackupsHandler) DeleteAllRuns(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	if err := h.service.DeleteAllRuns(r.Context(), instanceID); err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to delete backups")
		return
	}

	RespondJSON(w, r, http.StatusOK, map[string]bool{"deleted": true})
}

func (h *BackupsHandler) PreviewRestore(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	runID, err := strconv.ParseInt(chi.URLParam(r, "runID"), 10, 64)
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid run ID")
		return
	}

	if err := h.ensureRunOwnership(r.Context(), instanceID, runID); err != nil {
		h.respondRunError(w, err)
		return
	}

	var req restoreRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && err != io.EOF {
		RespondError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	mode, err := backups.ParseRestoreMode(req.Mode)
	if err != nil {
		RespondError(w, http.StatusBadRequest, err.Error())
		return
	}

	var planOpts *backups.RestorePlanOptions
	if len(req.ExcludeHashes) > 0 {
		planOpts = &backups.RestorePlanOptions{ExcludeHashes: req.ExcludeHashes}
	}

	plan, err := h.service.PlanRestoreDiff(r.Context(), runID, mode, planOpts)
	if err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to build restore plan")
		return
	}

	RespondJSON(w, r, http.StatusOK, plan)
}

func (h *BackupsHandler) ExecuteRestore(w http.ResponseWriter, r *http.Request) {
	instanceID, err := strconv.Atoi(chi.URLParam(r, "instanceID"))
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid instance ID")
		return
	}

	runID, err := strconv.ParseInt(chi.URLParam(r, "runID"), 10, 64)
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid run ID")
		return
	}

	if err := h.ensureRunOwnership(r.Context(), instanceID, runID); err != nil {
		h.respondRunError(w, err)
		return
	}

	var req restoreRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && err != io.EOF {
		RespondError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	mode, err := backups.ParseRestoreMode(req.Mode)
	if err != nil {
		RespondError(w, http.StatusBadRequest, err.Error())
		return
	}

	startPaused := true
	if req.StartPaused != nil {
		startPaused = *req.StartPaused
	}
	skipHashCheck := false
	if req.SkipHashCheck != nil {
		skipHashCheck = *req.SkipHashCheck
	}

	autoResume := true
	if req.AutoResumeVerified != nil {
		autoResume = *req.AutoResumeVerified
	}

	result, err := h.service.ExecuteRestore(r.Context(), instanceID, runID, mode, backups.RestoreOptions{
		DryRun:             req.DryRun,
		StartPaused:        startPaused,
		SkipHashCheck:      skipHashCheck,
		AutoResumeVerified: autoResume,
		ExcludeHashes:      req.ExcludeHashes,
	})
	if errors.Is(err, backups.ErrRestoreRunning) {
		RespondError(w, http.StatusConflict, "A restore of this instance is already running")
		return
	}
	if err != nil {
		RespondError(w, http.StatusInternalServerError, "Failed to execute restore")
		return
	}

	RespondJSON(w, r, http.StatusOK, result)
}

func (h *BackupsHandler) ensureRunOwnership(ctx context.Context, instanceID int, runID int64) error {
	run, err := h.service.GetRun(ctx, runID)
	if err != nil {
		return err
	}
	if run.InstanceID != instanceID {
		return sql.ErrNoRows
	}
	return nil
}

func (h *BackupsHandler) respondRunError(w http.ResponseWriter, err error) {
	if errors.Is(err, sql.ErrNoRows) {
		RespondError(w, http.StatusNotFound, "Backup run not found")
		return
	}
	RespondError(w, http.StatusInternalServerError, "Failed to load backup run")
}
