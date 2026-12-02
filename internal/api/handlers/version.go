// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"net/http"

	"github.com/autobrr/qui/internal/update"
	"github.com/autobrr/qui/pkg/version"
)

type latestReleaseProvider interface {
	LastCheck(ctx context.Context) (*version.Release, bool)
	RunningRelease(ctx context.Context) *version.Release
}

type VersionHandler struct {
	updateService  latestReleaseProvider
	currentVersion string
	availability   update.Availability
}

func NewVersionHandler(updateService latestReleaseProvider, currentVersion string, availability update.Availability) *VersionHandler {
	return &VersionHandler{
		updateService:  updateService,
		currentVersion: currentVersion,
		availability:   availability,
	}
}

type LatestVersionResponse struct {
	TagName     string `json:"tag_name"`
	Name        string `json:"name,omitempty"`
	HTMLURL     string `json:"html_url"`
	PublishedAt string `json:"published_at"`
	Body        string `json:"body,omitempty"`
}

type VersionResponse struct {
	Version                     string `json:"version"`
	LatestVersion               string `json:"latestVersion,omitempty"`
	UpdateAvailable             bool   `json:"updateAvailable"`
	SelfUpdate                  bool   `json:"selfUpdate"`
	SelfUpdateUnavailableReason string `json:"selfUpdateUnavailableReason"`
	Restart                     bool   `json:"restart"`
}

func (h *VersionHandler) GetVersion(w http.ResponseWriter, r *http.Request) {
	response := VersionResponse{
		Version:                     h.currentVersion,
		SelfUpdate:                  h.availability.SelfUpdate,
		SelfUpdateUnavailableReason: h.availability.SelfUpdateUnavailableReason,
		Restart:                     h.availability.Restart,
	}

	if release, _ := h.updateService.LastCheck(r.Context()); release != nil {
		response.LatestVersion = release.TagName
		response.UpdateAvailable = true
	}

	RespondJSON(w, r, http.StatusOK, response)
}

func (h *VersionHandler) GetLatestVersion(w http.ResponseWriter, r *http.Request) {
	release, checked := h.updateService.LastCheck(r.Context())
	if !checked {
		RespondError(w, http.StatusServiceUnavailable, "No update check has succeeded")
		return
	}
	if release == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	RespondJSON(w, r, http.StatusOK, releaseResponse(release))
}

func (h *VersionHandler) GetWhatsNew(w http.ResponseWriter, r *http.Request) {
	release := h.updateService.RunningRelease(r.Context())
	if release == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	RespondJSON(w, r, http.StatusOK, releaseResponse(release))
}

func releaseResponse(release *version.Release) LatestVersionResponse {
	response := LatestVersionResponse{
		TagName:     release.TagName,
		HTMLURL:     release.HTMLURL,
		PublishedAt: release.PublishedAt.Format("2006-01-02T15:04:05Z"),
	}

	if release.Name != nil {
		response.Name = *release.Name
	}
	if release.Body != nil {
		response.Body = *release.Body
	}
	return response
}
