// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/update"
	"github.com/autobrr/qui/pkg/version"
)

type stubReleaseProvider struct {
	release *version.Release
	checked bool
	running *version.Release
}

func (s stubReleaseProvider) LastCheck(context.Context) (*version.Release, bool) {
	return s.release, s.checked
}

func (s stubReleaseProvider) RunningRelease(context.Context) *version.Release {
	return s.running
}

func TestVersionHandler_GetVersion_NoUpdate(t *testing.T) {
	handler := NewVersionHandler(stubReleaseProvider{release: nil}, "v1.2.3", update.Availability{})

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/version", nil)
	rec := httptest.NewRecorder()
	handler.GetVersion(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)
	require.Equal(t, "application/json", rec.Header().Get("Content-Type"))

	var resp VersionResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
	require.Equal(t, "v1.2.3", resp.Version)
	require.False(t, resp.UpdateAvailable)
	require.Empty(t, resp.LatestVersion)
}

func TestVersionHandler_GetVersion_UpdateAvailable(t *testing.T) {
	handler := NewVersionHandler(stubReleaseProvider{release: &version.Release{
		TagName:     "v1.3.0",
		PublishedAt: time.Date(2026, 3, 2, 10, 0, 0, 0, time.UTC),
	}, checked: true}, "v1.2.3", update.Availability{})

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/version", nil)
	rec := httptest.NewRecorder()
	handler.GetVersion(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)

	var resp VersionResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
	require.Equal(t, "v1.2.3", resp.Version)
	require.True(t, resp.UpdateAvailable)
	require.Equal(t, "v1.3.0", resp.LatestVersion)
}

func TestVersionHandler_GetVersion_Availability(t *testing.T) {
	tests := []struct {
		name         string
		availability update.Availability
	}{
		{name: "none", availability: update.Availability{}},
		{name: "restart only", availability: update.Availability{Restart: true, SelfUpdateUnavailableReason: "disabled"}},
		{name: "both", availability: update.Availability{SelfUpdate: true, Restart: true}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handler := NewVersionHandler(stubReleaseProvider{}, "1.2.3", tt.availability)

			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/version", nil)
			rec := httptest.NewRecorder()
			handler.GetVersion(rec, req)

			require.Equal(t, http.StatusOK, rec.Code)

			var resp map[string]any
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
			require.Equal(t, tt.availability.SelfUpdate, resp["selfUpdate"])
			require.Equal(t, tt.availability.Restart, resp["restart"])
			require.Equal(t, tt.availability.SelfUpdateUnavailableReason, resp["selfUpdateUnavailableReason"])
		})
	}
}

func TestVersionHandler_GetLatestVersion_TellsTheCheckResultsApart(t *testing.T) {
	newer := &version.Release{
		TagName:     "v1.3.0",
		HTMLURL:     "https://example.invalid/releases/v1.3.0",
		PublishedAt: time.Date(2026, 3, 2, 10, 0, 0, 0, time.UTC),
	}

	tests := []struct {
		name     string
		provider stubReleaseProvider
		wantCode int
		wantTag  string
	}{
		{name: "no check succeeded", provider: stubReleaseProvider{}, wantCode: http.StatusServiceUnavailable},
		{name: "no newer release", provider: stubReleaseProvider{checked: true}, wantCode: http.StatusNoContent},
		{name: "newer release", provider: stubReleaseProvider{release: newer, checked: true}, wantCode: http.StatusOK, wantTag: "v1.3.0"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handler := NewVersionHandler(tt.provider, "v1.2.3", update.Availability{})

			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/version/latest", nil)
			rec := httptest.NewRecorder()
			handler.GetLatestVersion(rec, req)

			require.Equal(t, tt.wantCode, rec.Code)
			if tt.wantTag == "" {
				return
			}
			var resp LatestVersionResponse
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
			require.Equal(t, tt.wantTag, resp.TagName)
		})
	}
}

func TestVersionHandler_GetWhatsNew_AnswersTheNotesOfTheRunningVersion(t *testing.T) {
	running := &version.Release{
		TagName:     "v1.2.3",
		Name:        new("qui v1.2.3"),
		HTMLURL:     "https://example.invalid/releases/v1.2.3",
		PublishedAt: time.Date(2026, 3, 2, 10, 0, 0, 0, time.UTC),
		Body:        new("Highlights"),
	}
	handler := NewVersionHandler(stubReleaseProvider{checked: true, running: running}, "v1.2.3", update.Availability{})

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/version/whats-new", nil)
	rec := httptest.NewRecorder()
	handler.GetWhatsNew(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)
	var resp LatestVersionResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &resp))
	require.Equal(t, LatestVersionResponse{
		TagName:     "v1.2.3",
		Name:        "qui v1.2.3",
		HTMLURL:     "https://example.invalid/releases/v1.2.3",
		PublishedAt: "2026-03-02T10:00:00Z",
		Body:        "Highlights",
	}, resp)
}

func TestVersionHandler_GetWhatsNew_AnswersNoContentWithoutNotes(t *testing.T) {
	handler := NewVersionHandler(stubReleaseProvider{checked: true}, "v1.2.3", update.Availability{})

	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/version/whats-new", nil)
	rec := httptest.NewRecorder()
	handler.GetWhatsNew(rec, req)

	require.Equal(t, http.StatusNoContent, rec.Code)
	require.Empty(t, rec.Body.Bytes())
}
