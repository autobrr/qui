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
	routePattern := func(method, path string) string {
		routeCtx := chi.NewRouteContext()
		ctx := context.WithValue(t.Context(), chi.RouteCtxKey, routeCtx)
		req := httptest.NewRequestWithContext(ctx, method, strings.Replace(path, "{api-key}", rig.key, 1), strings.NewReader(""))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		rig.router.ServeHTTP(httptest.NewRecorder(), req)
		return routeCtx.RoutePattern()
	}

	routed := 0
	require.NoError(t, chi.Walk(rig.router, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if !strings.Contains(route, "/api/v2/") {
			return nil
		}
		routed++
		require.Equal(t, route, routePattern(method, route), "plain %s %s", method, route)
		for form, path := range encodedForms(route) {
			require.Equal(t, route, routePattern(method, path), "%s %s with an %s", method, path, form)
		}
		return nil
	}))
	require.NotZero(t, routed)
}

func TestProxyRefusesAnEncodedDeleteWithFilesOfAHelperTorrent(t *testing.T) {
	t.Parallel()
	r := newHelperProxyRig(t)
	keys := models.NewClientAPIKeyStore(r.db)
	key, _, err := keys.Create(t.Context(), "sonarr", r.instanceID)
	require.NoError(t, err)
	r.handler.clientAPIKeyStore = keys
	router := chi.NewRouter()
	r.handler.Routes(router)
	send := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/proxy/"+key+"/api/v2/"+path, strings.NewReader("hashes="+proxyHashA+"&deleteFiles=true"))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}

	plain := send("torrents/delete")
	require.Equal(t, http.StatusConflict, plain.Code)
	for form, path := range encodedForms("torrents/delete") {
		rec := send(path)

		require.Equal(t, http.StatusConflict, rec.Code, form)
		require.Equal(t, plain.Body.String(), rec.Body.String(), form)
	}
	require.Zero(t, r.stub.Calls("torrents/delete"), "qBittorrent gets no delete")
}
