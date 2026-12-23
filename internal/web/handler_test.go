// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package web

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/buildinfo"
)

func TestPageCarriesTheVersionAndCommitOfItsBuild(t *testing.T) {
	builtFrom := buildinfo.Commit
	t.Cleanup(func() { buildinfo.Commit = builtFrom })
	buildinfo.Commit = "4f1c2ab9\n"

	router := chi.NewRouter()
	NewHandler("1.15.0", "", fstest.MapFS{
		"index.html": {Data: []byte("<html><head></head><body></body></html>")},
	}).RegisterRoutes(router)

	page := httptest.NewRecorder()
	router.ServeHTTP(page, httptest.NewRequest(http.MethodGet, "/dashboard", nil))

	require.Contains(t, page.Body.String(), `<head><script>window.__QUI_BASE_URL__="/";window.__QUI_VERSION__="1.15.0";window.__QUI_COMMIT__="4f1c2ab9";</script></head>`)
}

func TestManifestLinkKeepsItsCredentialsUnderABaseURL(t *testing.T) {
	router := chi.NewRouter()
	NewHandler("1.15.0", "/qui/", fstest.MapFS{
		"index.html": {Data: []byte(`<html><head><link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials"></head><body></body></html>`)},
	}).RegisterRoutes(router)

	page := httptest.NewRecorder()
	router.ServeHTTP(page, httptest.NewRequest(http.MethodGet, "/dashboard", nil))

	require.Contains(t, page.Body.String(), `<link rel="manifest" href="/qui/manifest.webmanifest" crossorigin="use-credentials">`)
}
