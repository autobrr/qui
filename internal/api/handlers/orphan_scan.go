// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/api/shape"
	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/orphanscan"
)

const (
	previewSortSizeDesc          = "size_desc"
	previewSortDirectorySizeDesc = "directory_size_desc"
)

type OrphanScanHandler struct {
	store         *models.OrphanScanStore
	instanceStore *models.InstanceStore
	service       *orphanscan.Service
}

func NewOrphanScanHandler(store *models.OrphanScanStore, instanceStore *models.InstanceStore, service *orphanscan.Service) *OrphanScanHandler {
	return &OrphanScanHandler{
		store:         store,
		instanceStore: instanceStore,
		service:       service,
	}
}

func (h *OrphanScanHandler) requireFilesystemAccess(w http.ResponseWriter, r *http.Request, instanceID int) bool {
	instance, err := h.instanceStore.Get(r.Context(), instanceID)
	if err != nil {
		if errors.Is(err, models.ErrInstanceNotFound) {
			RespondError(w, http.StatusNotFound, "Instance not found")
			return false
		}
		log.Error().Err(err).Int("instanceID", instanceID).Msg("orphanscan: failed to get instance")
		RespondError(w, http.StatusInternalServerError, "Failed to get instance")
		return false
	}

	if !models.FilesystemCapabilitiesOf(instance).Has(models.CapabilityRead) {
		RespondError(w, http.StatusForbidden, "Orphan scanning needs access to the instance's files. Enable Local Filesystem Access, or set up SSH access, in instance settings first.")
		return false
	}

	return true
}

type OrphanScanSettingsPayload struct {
	Enabled             *bool                         `json:"enabled"`
	GracePeriodMinutes  *int                          `json:"gracePeriodMinutes" minimum:"0"`
	IgnorePaths         []string                      `json:"ignorePaths"`
	ScanIntervalHours   *int                          `json:"scanIntervalHours" minimum:"1"`
	PreviewSort         *models.OrphanScanPreviewSort `json:"previewSort" api:"enum"`
	MaxFilesPerRun      *int                          `json:"maxFilesPerRun" minimum:"1"`
	AutoCleanupEnabled  *bool                         `json:"autoCleanupEnabled" desc:"Auto-Cleanup for Scheduled Scans. When enabled, scheduled scans will automatically delete orphans without requiring manual confirmation. Manual scans will always show a preview first."`
	AutoCleanupMaxFiles *int                          `json:"autoCleanupMaxFiles" minimum:"1" desc:"Max Files Threshold. Safety limit: if a scheduled scan finds more orphan files than this threshold, it will skip auto-cleanup and require manual review. qui counts every orphan file that the scan finds, also the ones that Max Items leaves out of the preview. A Blu-ray or DVD folder counts as one file. Abandoned directories, and files that only a link base directory brings into the scan, do not count toward it."`
	ScanDefaultSavePath *bool                         `json:"scanDefaultSavePath"`
	ScanCategoryPaths   *bool                         `json:"scanCategoryPaths" desc:"Cleared when scanDefaultSavePath is false"`
	DeleteAbandonedDirs *bool                         `json:"deleteAbandonedDirs"`
}

type OrphanScanStarted struct {
	RunID int64 `json:"runId" format:"int64" desc:"ID of the created scan run"`
}

type OrphanScanDeletionStarted struct {
	Status string `json:"status" example:"deleting"`
}

type OrphanScanRunCanceled struct {
	Status string `json:"status" example:"canceled"`
}

type OrphanScanRunWithFiles struct {
	orphanScanRunResponse `api:"allOf"`
	Files                 []*models.OrphanScanFile `json:"files"`
}

func (h *OrphanScanHandler) GetSettings(w http.ResponseWriter, r *http.Request, io shape.IO[shape.None, *models.OrphanScanSettings]) {
	instanceID, err := parseInstanceID(w, r)
	if err != nil {
		return
	}

	if !h.requireFilesystemAccess(w, r, instanceID) {
		return
	}

	settings, err := h.store.GetSettings(r.Context(), instanceID)
	if err != nil {
		log.Error().Err(err).Int("instanceID", instanceID).Msg("orphanscan: failed to get settings")
		RespondError(w, http.StatusInternalServerError, "Failed to get settings")
		return
	}

	if settings == nil {
		defaults := orphanscan.DefaultSettings()
		settings = &models.OrphanScanSettings{
			InstanceID:          instanceID,
			Enabled:             defaults.Enabled,
			GracePeriodMinutes:  defaults.GracePeriodMinutes,
			IgnorePaths:         defaults.IgnorePaths,
			ScanIntervalHours:   defaults.ScanIntervalHours,
			PreviewSort:         defaults.PreviewSort,
			MaxFilesPerRun:      defaults.MaxFilesPerRun,
			AutoCleanupEnabled:  defaults.AutoCleanupEnabled,
			AutoCleanupMaxFiles: defaults.AutoCleanupMaxFiles,
			ScanDefaultSavePath: defaults.ScanDefaultSavePath,
			ScanCategoryPaths:   defaults.ScanCategoryPaths,
			DeleteAbandonedDirs: defaults.DeleteAbandonedDirs,
		}
	}

	io.Respond(w, r, http.StatusOK, settings)
}

func (h *OrphanScanHandler) UpdateSettings(w http.ResponseWriter, r *http.Request, io shape.IO[OrphanScanSettingsPayload, *models.OrphanScanSettings]) {
	instanceID, err := parseInstanceID(w, r)
	if err != nil {
		return
	}

	if !h.requireFilesystemAccess(w, r, instanceID) {
		return
	}

	payload, err := io.Body(r)
	if err != nil {
		log.Warn().Err(err).Int("instanceID", instanceID).Msg("orphanscan: failed to decode settings payload")
		RespondError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	settings, err := h.store.GetSettings(r.Context(), instanceID)
	if err != nil {
		log.Error().Err(err).Int("instanceID", instanceID).Msg("orphanscan: failed to get existing settings")
		RespondError(w, http.StatusInternalServerError, "Failed to get settings")
		return
	}

	if settings == nil {
		defaults := orphanscan.DefaultSettings()
		settings = &models.OrphanScanSettings{
			InstanceID:          instanceID,
			Enabled:             defaults.Enabled,
			GracePeriodMinutes:  defaults.GracePeriodMinutes,
			IgnorePaths:         defaults.IgnorePaths,
			ScanIntervalHours:   defaults.ScanIntervalHours,
			PreviewSort:         defaults.PreviewSort,
			MaxFilesPerRun:      defaults.MaxFilesPerRun,
			AutoCleanupEnabled:  defaults.AutoCleanupEnabled,
			AutoCleanupMaxFiles: defaults.AutoCleanupMaxFiles,
			ScanDefaultSavePath: defaults.ScanDefaultSavePath,
			ScanCategoryPaths:   defaults.ScanCategoryPaths,
			DeleteAbandonedDirs: defaults.DeleteAbandonedDirs,
		}
	}

	if msg := applyOrphanScanSettingsPayload(settings, &payload); msg != "" {
		RespondError(w, http.StatusBadRequest, msg)
		return
	}

	if len(settings.IgnorePaths) > 0 {
		if h.service == nil {
			RespondError(w, http.StatusServiceUnavailable, "Orphan scan service not available")
			return
		}
		dialect, err := h.service.PathDialect(r.Context(), instanceID)
		if err != nil {
			log.Error().Err(err).Int("instanceID", instanceID).Msg("orphanscan: failed to resolve the instance's filesystem")
			RespondError(w, http.StatusInternalServerError, "Failed to resolve the instance's filesystem access")
			return
		}
		normalized, err := orphanscan.NormalizeIgnorePaths(dialect, settings.IgnorePaths)
		if err != nil {
			RespondError(w, http.StatusBadRequest, err.Error())
			return
		}
		settings.IgnorePaths = normalized
	}

	savedSettings, err := h.store.UpsertSettings(r.Context(), settings)
	if err != nil {
		log.Error().Err(err).Int("instanceID", instanceID).Msg("orphanscan: failed to save settings")
		RespondError(w, http.StatusInternalServerError, "Failed to save settings")
		return
	}

	io.Respond(w, r, http.StatusOK, savedSettings)
}

func applyOrphanScanSettingsPayload(settings *models.OrphanScanSettings, payload *OrphanScanSettingsPayload) string {
	if payload.Enabled != nil {
		settings.Enabled = *payload.Enabled
	}
	if payload.GracePeriodMinutes != nil {
		if *payload.GracePeriodMinutes < 0 {
			return "Grace period must be non-negative"
		}
		settings.GracePeriodMinutes = *payload.GracePeriodMinutes
	}
	if payload.IgnorePaths != nil {
		settings.IgnorePaths = payload.IgnorePaths
	}
	if payload.ScanIntervalHours != nil {
		if *payload.ScanIntervalHours < 1 {
			return "Scan interval must be at least 1 hour"
		}
		settings.ScanIntervalHours = *payload.ScanIntervalHours
	}
	if payload.PreviewSort != nil {
		if *payload.PreviewSort != "" && *payload.PreviewSort != previewSortSizeDesc && *payload.PreviewSort != previewSortDirectorySizeDesc {
			return "Invalid preview sort: must be 'size_desc' or 'directory_size_desc'"
		}
		if *payload.PreviewSort == "" {
			settings.PreviewSort = previewSortSizeDesc
		} else {
			settings.PreviewSort = *payload.PreviewSort
		}
	}
	if payload.MaxFilesPerRun != nil {
		if *payload.MaxFilesPerRun < 1 {
			return "Max files per run must be at least 1"
		}
		settings.MaxFilesPerRun = *payload.MaxFilesPerRun
	}
	if payload.AutoCleanupEnabled != nil {
		settings.AutoCleanupEnabled = *payload.AutoCleanupEnabled
	}
	if payload.AutoCleanupMaxFiles != nil {
		if *payload.AutoCleanupMaxFiles < 1 {
			return "Auto-cleanup max files threshold must be at least 1"
		}
		settings.AutoCleanupMaxFiles = *payload.AutoCleanupMaxFiles
	}
	if payload.ScanDefaultSavePath != nil {
		settings.ScanDefaultSavePath = *payload.ScanDefaultSavePath
	}
	if payload.ScanCategoryPaths != nil {
		settings.ScanCategoryPaths = *payload.ScanCategoryPaths
	}
	settings.ScanCategoryPaths = settings.ScanDefaultSavePath && settings.ScanCategoryPaths
	if payload.DeleteAbandonedDirs != nil {
		settings.DeleteAbandonedDirs = *payload.DeleteAbandonedDirs
	}
	return ""
}

func (h *OrphanScanHandler) TriggerScan(w http.ResponseWriter, r *http.Request, io shape.IO[shape.None, OrphanScanStarted]) {
	instanceID, err := parseInstanceID(w, r)
	if err != nil {
		return
	}

	if !h.requireFilesystemAccess(w, r, instanceID) {
		return
	}

	if h.service == nil {
		RespondError(w, http.StatusServiceUnavailable, "Orphan scan service not available")
		return
	}

	runID, err := h.service.TriggerScan(r.Context(), instanceID, "manual")
	if err != nil {
		if errors.Is(err, orphanscan.ErrScanInProgress) {
			if active, aErr := h.store.GetMostRecentActiveRun(r.Context(), instanceID); aErr == nil && active != nil {
				RespondError(w, http.StatusConflict,
					fmt.Sprintf(
						"A scan is already in progress for this instance (runId=%d status=%s startedAt=%s)",
						active.ID,
						active.Status,
						active.StartedAt.UTC().Format(time.RFC3339),
					),
				)
				return
			}

			RespondError(w, http.StatusConflict, "A scan is already in progress for this instance")
			return
		}
		log.Error().Err(err).Int("instanceID", instanceID).Msg("orphanscan: failed to trigger scan")
		RespondError(w, http.StatusInternalServerError, "Failed to start scan")
		return
	}

	io.Respond(w, r, http.StatusAccepted, OrphanScanStarted{RunID: runID})
}

func (h *OrphanScanHandler) ListRuns(w http.ResponseWriter, r *http.Request, io shape.IO[shape.None, []orphanScanRunResponse]) {
	instanceID, err := parseInstanceID(w, r)
	if err != nil {
		return
	}

	if !h.requireFilesystemAccess(w, r, instanceID) {
		return
	}

	limit := 10
	if limitStr := r.URL.Query().Get("limit"); limitStr != "" {
		if parsed, err := strconv.Atoi(limitStr); err == nil && parsed > 0 && parsed <= 100 {
			limit = parsed
		}
	}

	runs, err := h.store.ListRuns(r.Context(), instanceID, limit)
	if err != nil {
		log.Error().Err(err).Int("instanceID", instanceID).Msg("orphanscan: failed to list runs")
		RespondError(w, http.StatusInternalServerError, "Failed to list runs")
		return
	}

	listed := make([]orphanScanRunResponse, len(runs))
	for i, run := range runs {
		listed[i] = h.withProgress(run)
	}

	io.Respond(w, r, http.StatusOK, listed)
}

type orphanScanRunResponse struct {
	*models.OrphanScanRun
	Progress *orphanscan.ScanProgress `json:"progress,omitzero"`
}

func (h *OrphanScanHandler) withProgress(run *models.OrphanScanRun) orphanScanRunResponse {
	response := orphanScanRunResponse{OrphanScanRun: run}
	if h.service == nil {
		return response
	}
	if progress, ok := h.service.ScanProgress(run.ID); ok {
		response.Progress = &progress
	}
	return response
}

func (h *OrphanScanHandler) GetRun(w http.ResponseWriter, r *http.Request, io shape.IO[shape.None, OrphanScanRunWithFiles]) {
	instanceID, err := parseInstanceID(w, r)
	if err != nil {
		return
	}

	if !h.requireFilesystemAccess(w, r, instanceID) {
		return
	}

	runIDStr := chi.URLParam(r, "runID")
	runID, err := strconv.ParseInt(runIDStr, 10, 64)
	if err != nil || runID <= 0 {
		RespondError(w, http.StatusBadRequest, "Invalid run ID")
		return
	}

	run, err := h.store.GetRun(r.Context(), runID)
	if err != nil {
		log.Error().Err(err).Int64("runID", runID).Msg("orphanscan: failed to get run")
		RespondError(w, http.StatusInternalServerError, "Failed to get run")
		return
	}
	if run == nil {
		RespondError(w, http.StatusNotFound, "Run not found")
		return
	}

	if run.InstanceID != instanceID {
		RespondError(w, http.StatusNotFound, "Run not found")
		return
	}

	limit := 100
	offset := 0
	if limitStr := r.URL.Query().Get("limit"); limitStr != "" {
		if parsed, err := strconv.Atoi(limitStr); err == nil && parsed > 0 && parsed <= 1000 {
			limit = parsed
		}
	}
	if offsetStr := r.URL.Query().Get("offset"); offsetStr != "" {
		if parsed, err := strconv.Atoi(offsetStr); err == nil && parsed >= 0 {
			offset = parsed
		}
	}

	previewSort := "size_desc"
	if settings, sErr := h.store.GetSettings(r.Context(), instanceID); sErr == nil && settings != nil && settings.PreviewSort != "" {
		previewSort = string(settings.PreviewSort)
	}

	files, err := h.store.ListFiles(r.Context(), runID, limit, offset, previewSort)
	if err != nil {
		log.Error().Err(err).Int64("runID", runID).Msg("orphanscan: failed to list files")
		RespondError(w, http.StatusInternalServerError, "Failed to get files")
		return
	}

	if files == nil {
		files = []*models.OrphanScanFile{}
	}

	io.Respond(w, r, http.StatusOK, OrphanScanRunWithFiles{
		orphanScanRunResponse: h.withProgress(run),
		Files:                 files,
	})
}

func (h *OrphanScanHandler) ConfirmDeletion(w http.ResponseWriter, r *http.Request, io shape.IO[shape.None, OrphanScanDeletionStarted]) {
	instanceID, err := parseInstanceID(w, r)
	if err != nil {
		return
	}

	if !h.requireFilesystemAccess(w, r, instanceID) {
		return
	}

	runIDStr := chi.URLParam(r, "runID")
	runID, err := strconv.ParseInt(runIDStr, 10, 64)
	if err != nil || runID <= 0 {
		RespondError(w, http.StatusBadRequest, "Invalid run ID")
		return
	}

	run, err := h.store.GetRun(r.Context(), runID)
	if err != nil {
		log.Error().Err(err).Int64("runID", runID).Msg("orphanscan: failed to get run for confirmation")
		RespondError(w, http.StatusInternalServerError, "Failed to get run")
		return
	}
	if run == nil {
		RespondError(w, http.StatusNotFound, "Run not found")
		return
	}

	if run.InstanceID != instanceID {
		RespondError(w, http.StatusNotFound, "Run not found")
		return
	}

	if h.service == nil {
		RespondError(w, http.StatusServiceUnavailable, "Orphan scan service not available")
		return
	}

	if err := h.service.ConfirmDeletion(r.Context(), instanceID, runID); err != nil {
		if errors.Is(err, orphanscan.ErrScanInProgress) {
			RespondError(w, http.StatusConflict, "A scan or deletion is already in progress for this instance")
			return
		}
		if errors.Is(err, orphanscan.ErrRunNotFound) {
			RespondError(w, http.StatusNotFound, "Run not found")
			return
		}
		if errors.Is(err, orphanscan.ErrInvalidRunStatus) {
			RespondError(w, http.StatusBadRequest, err.Error())
			return
		}
		if errors.Is(err, fsops.ErrNotCapable) {
			RespondError(w, http.StatusConflict, orphanscan.RemoteNoIdentityMessage)
			return
		}
		if errors.Is(err, orphanscan.ErrFilesystemModeChanged) {
			RespondError(w, http.StatusConflict, orphanscan.FilesystemModeChangedMessage)
			return
		}
		log.Error().Err(err).Int64("runID", runID).Msg("orphanscan: failed to confirm deletion")
		RespondError(w, http.StatusInternalServerError, "Failed to start deletion")
		return
	}

	io.Respond(w, r, http.StatusAccepted, OrphanScanDeletionStarted{Status: "deleting"})
}

func (h *OrphanScanHandler) CancelRun(w http.ResponseWriter, r *http.Request, io shape.IO[shape.None, OrphanScanRunCanceled]) {
	instanceID, err := parseInstanceID(w, r)
	if err != nil {
		return
	}

	if !h.requireFilesystemAccess(w, r, instanceID) {
		return
	}

	runIDStr := chi.URLParam(r, "runID")
	runID, err := strconv.ParseInt(runIDStr, 10, 64)
	if err != nil || runID <= 0 {
		RespondError(w, http.StatusBadRequest, "Invalid run ID")
		return
	}

	run, err := h.store.GetRun(r.Context(), runID)
	if err != nil {
		log.Error().Err(err).Int64("runID", runID).Msg("orphanscan: failed to get run for cancellation")
		RespondError(w, http.StatusInternalServerError, "Failed to get run")
		return
	}
	if run == nil {
		RespondError(w, http.StatusNotFound, "Run not found")
		return
	}

	if run.InstanceID != instanceID {
		RespondError(w, http.StatusNotFound, "Run not found")
		return
	}

	if h.service == nil {
		RespondError(w, http.StatusServiceUnavailable, "Orphan scan service not available")
		return
	}

	if err := h.service.CancelRun(r.Context(), runID); err != nil {
		if errors.Is(err, orphanscan.ErrRunNotFound) {
			RespondError(w, http.StatusNotFound, "Run not found")
			return
		}
		if errors.Is(err, orphanscan.ErrCannotCancelDuringDeletion) {
			RespondError(w, http.StatusConflict, err.Error())
			return
		}
		if errors.Is(err, orphanscan.ErrRunAlreadyFinished) || errors.Is(err, orphanscan.ErrInvalidRunStatus) {
			RespondError(w, http.StatusBadRequest, err.Error())
			return
		}
		log.Error().Err(err).Int64("runID", runID).Msg("orphanscan: failed to cancel run")
		RespondError(w, http.StatusInternalServerError, "Failed to cancel run")
		return
	}

	io.Respond(w, r, http.StatusOK, OrphanScanRunCanceled{Status: "canceled"})
}
