// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func encodedForms(path string) map[string]string {
	dir, name, _ := strings.CutLast(path, "/")
	return map[string]string{
		"escaped letter": dir + "/" + fmt.Sprintf("%%%02X", name[0]) + name[1:],
		"escaped slash":  dir + "%2F" + name,
	}
}

func TestProxyRoutesAnEncodedPathToThePlainPathHandler(t *testing.T) {
	t.Parallel()
	rig := newNoterRig(t, qbtstub.New(t, t.TempDir()).URL)
	serve := func(method, path string) (string, int) {
		routeCtx := chi.NewRouteContext()
		ctx := context.WithValue(t.Context(), chi.RouteCtxKey, routeCtx)
		req := httptest.NewRequestWithContext(ctx, method, strings.Replace(path, "{api-key}", rig.key, 1), strings.NewReader(""))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		rec := httptest.NewRecorder()
		rig.router.ServeHTTP(rec, req)
		return routeCtx.RoutePattern(), rec.Code
	}

	routed := 0
	require.NoError(t, chi.Walk(rig.router, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if !strings.Contains(route, "/api/v2/") {
			return nil
		}
		routed++
		pattern, status := serve(method, route)
		require.Equal(t, route, pattern, "plain %s %s", method, route)
		for form, path := range encodedForms(route) {
			pattern, encodedStatus := serve(method, path)
			require.Equal(t, route, pattern, "%s %s with an %s", method, path, form)
			require.Equal(t, status, encodedStatus, "%s %s with an %s", method, path, form)
		}
		return nil
	}))
	require.NotZero(t, routed)
}

func (r *proxyRig) routed() func(path, body string) *httptest.ResponseRecorder {
	send := r.routedAs()
	return func(path, body string) *httptest.ResponseRecorder {
		return send(http.MethodPost, path, "application/x-www-form-urlencoded", body)
	}
}

func (r *proxyRig) routedAs() func(method, path, contentType, body string) *httptest.ResponseRecorder {
	keys := models.NewClientAPIKeyStore(r.db)
	key, _, err := keys.Create(r.t.Context(), "sonarr", r.instanceID)
	require.NoError(r.t, err)
	r.handler.clientAPIKeyStore = keys
	router := chi.NewRouter()
	r.handler.Routes(router)
	return func(method, path, contentType, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(r.t.Context(), method, "/proxy/"+key+"/api/v2/"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", contentType)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
}

func TestProxyRefusesAnEncodedDeleteWithFilesOfAHelperTorrent(t *testing.T) {
	t.Parallel()
	r := newHelperProxyRig(t)
	send := r.routed()
	body := "hashes=" + proxyHashA + "&deleteFiles=true"

	plain := send("torrents/delete", body)
	require.Equal(t, http.StatusConflict, plain.Code)
	for form, path := range encodedForms("torrents/delete") {
		rec := send(path, body)

		require.Equal(t, http.StatusConflict, rec.Code, form)
		require.Equal(t, plain.Body.String(), rec.Body.String(), form)
	}
	require.Zero(t, r.stub.Calls("torrents/delete"), "qBittorrent gets no delete")
}

func TestProxyRefusesAnEncodedWriteToAHeldTorrent(t *testing.T) {
	t.Parallel()
	r := newHeldProxyRig(t)
	send := r.routed()
	body := "hashes=" + heldV1 + "&location=" + r.p("torrents/movies")

	for form, path := range encodedForms("torrents/setLocation") {
		rec := send(path, body)

		require.Equal(t, http.StatusConflict, rec.Code, form)
		require.Equal(t, "a Transfer holds this torrent\n", rec.Body.String(), form)
	}
	require.Zero(t, r.stub.Calls("torrents/setLocation"), "qBittorrent gets no refused write")
}
