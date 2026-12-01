// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type walkedRoute struct {
	method, pattern string
}

func FuzzProxyRoutesAnyEncodingOfAPathLikeThePlainPath(f *testing.F) {
	for _, seed := range []struct {
		pick uint8
		mask []byte
	}{
		{0, []byte{0x01}},
		{3, []byte{0x00, 0x00, 0x10}},
		{7, []byte{0x08}},
		{11, []byte{0xff, 0xff, 0xff, 0xff}},
		{19, []byte{0x55, 0xaa, 0x55, 0xaa}},
		{23, []byte{0x00, 0x00, 0x00, 0x80}},
		{5, nil},
	} {
		f.Add(seed.pick, seed.mask)
	}

	qb := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch strings.TrimPrefix(r.URL.Path, "/api/v2/") {
		case "auth/login":
			_, _ = w.Write([]byte("Ok."))
		case "app/webapiVersion":
			_, _ = w.Write([]byte("2.11.4"))
		case "app/version":
			_, _ = w.Write([]byte("v5.1.0"))
		case "sync/maindata":
			_, _ = w.Write([]byte(`{"rid":1,"full_update":true}`))
		case "torrents/info", "torrents/tags", "torrents/trackers", "torrents/files":
			_, _ = w.Write([]byte("[]"))
		default:
			_, _ = w.Write([]byte("{}"))
		}
	}))
	f.Cleanup(qb.Close)
	db := testdb.NewMigratedSQLite(f, "proxy-encoded-path")
	instanceStore, err := models.NewInstanceStore(db, make([]byte, 32))
	if err != nil {
		f.Fatal(err)
	}
	instance, err := instanceStore.Create(f.Context(), "test", qb.URL, "", "", nil, nil, false, nil)
	if err != nil {
		f.Fatal(err)
	}
	keys := models.NewClientAPIKeyStore(db)
	key, _, err := keys.Create(f.Context(), "autobrr", instance.ID)
	if err != nil {
		f.Fatal(err)
	}
	pool, err := qbittorrent.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), 10*time.Second)
	if err != nil {
		f.Fatal(err)
	}
	f.Cleanup(func() { _ = pool.Close() })
	router := chi.NewRouter()
	NewHandler(pool, keys, instanceStore, qbittorrent.NewSyncManager(pool, nil), nil, nil, "/").Routes(router)

	var routes []walkedRoute
	if err := chi.Walk(router, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		if strings.Contains(route, "/api/v2/") {
			routes = append(routes, walkedRoute{method: method, pattern: route})
		}
		return nil
	}); err != nil {
		f.Fatal(err)
	}
	slices.SortFunc(routes, func(a, b walkedRoute) int {
		return strings.Compare(a.method+" "+a.pattern, b.method+" "+b.pattern)
	})
	const prefix = "/proxy/{api-key}/"

	f.Fuzz(func(t *testing.T, pick uint8, mask []byte) {
		route := routes[int(pick)%len(routes)]
		suffix, ok := strings.CutPrefix(route.pattern, prefix)
		if !ok {
			t.Fatalf("route %q has no prefix %q", route.pattern, prefix)
		}
		var encoded strings.Builder
		for i := range len(suffix) {
			if i/8 < len(mask) && mask[i/8]>>(i%8)&1 == 1 {
				fmt.Fprintf(&encoded, "%%%02X", suffix[i])
			} else {
				encoded.WriteByte(suffix[i])
			}
		}

		serve := func(path string) (string, int) {
			routeCtx := chi.NewRouteContext()
			ctx := context.WithValue(t.Context(), chi.RouteCtxKey, routeCtx)
			req := httptest.NewRequestWithContext(ctx, route.method, "/proxy/"+key+"/"+path, strings.NewReader(""))
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			return routeCtx.RoutePattern(), rec.Code
		}
		plainPattern, plainStatus := serve(suffix)
		encodedPattern, encodedStatus := serve(encoded.String())
		if plainPattern != route.pattern || encodedPattern != route.pattern || encodedStatus != plainStatus {
			t.Fatalf("%s %s reaches %q with %d, and as %q reaches %q with %d", route.method, suffix, plainPattern, plainStatus, encoded.String(), encodedPattern, encodedStatus)
		}
	})
}
