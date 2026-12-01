// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/autobrr/qui/internal/models"
)

func FuzzRewriteKeepsTheInstanceBasePathBeforeTheRequestPath(f *testing.F) {
	for _, seed := range []struct {
		instanceBase, requestPath string
		quiBase                   bool
	}{
		{"/qbittorrent", "/api/v2/app/webapiVersion", false},
		{"/qbittorrent/", "/api/v2/app/webapiVersion", true},
		{"/qbittorrent", "", false},
		{"/a/b/", "/", true},
		{"", "/api/v2/torrents/info", false},
		{"/", "/api/v2/torrents/info", true},
		{"", "", false},
	} {
		f.Add(seed.instanceBase, seed.requestPath, seed.quiBase)
	}
	const apiKey = "abc123"
	f.Fuzz(func(t *testing.T, instanceBase, requestPath string, quiBase bool) {
		if strings.Contains(instanceBase, "//") || strings.Contains(requestPath, "//") ||
			(instanceBase != "" && !strings.HasPrefix(instanceBase, "/")) ||
			(requestPath != "" && !strings.HasPrefix(requestPath, "/")) {
			t.Skip()
		}
		basePath, proxyPrefix := "/", "/proxy/"+apiKey
		if quiBase {
			basePath, proxyPrefix = "/qui/", "/qui/proxy/"+apiKey
		}
		h := NewHandler(nil, nil, nil, nil, nil, nil, basePath)
		instanceURL := &url.URL{Scheme: "http", Host: "127.0.0.1:8080", Path: instanceBase}

		routeCtx := chi.NewRouteContext()
		routeCtx.URLParams.Add("api-key", apiKey)
		ctx := context.WithValue(t.Context(), chi.RouteCtxKey, routeCtx)
		ctx = context.WithValue(ctx, ClientAPIKeyContextKey, &models.ClientAPIKey{ClientName: "autobrr", InstanceID: 7})
		ctx = context.WithValue(ctx, InstanceIDContextKey, 7)
		ctx = context.WithValue(ctx, proxyContextKey, &proxyContext{instanceID: 7, instanceURL: instanceURL})
		req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/", nil)
		req.URL.Path = proxyPrefix + requestPath
		pr := &httputil.ProxyRequest{In: req, Out: req.Clone(ctx)}

		h.rewriteRequest(pr)

		got := pr.Out.URL.Path
		base := strings.TrimSuffix(instanceBase, "/")
		request := strings.TrimPrefix(requestPath, "/")
		join, ok := strings.CutPrefix(got, base)
		if ok {
			join, ok = strings.CutSuffix(join, request)
		}
		if !ok || join != "/" {
			t.Fatalf("instance base %q and request %q give %q, want %q, one slash, then %q", instanceBase, requestPath, got, base, request)
		}
	})
}
