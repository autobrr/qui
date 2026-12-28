// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRedirectDoesNotCarryAPIKeyInReferer(t *testing.T) {
	t.Parallel()

	referers := make(chan string, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/landing" {
			http.Redirect(w, r, "/landing", http.StatusFound)
			return
		}
		referers <- r.Header.Get("Referer")
		_, _ = w.Write([]byte("<rss></rss>"))
	}))
	t.Cleanup(server.Close)

	client := NewClient(Config{Host: server.URL, APIKey: "fake-jackett-api-key-0000", DirectMode: true})
	if _, err := client.SearchDirectCtx(t.Context(), "test", nil); err != nil {
		t.Fatalf("SearchDirectCtx() error = %v", err)
	}
	if got := <-referers; got != "" {
		t.Errorf("Referer = %q, want none", got)
	}
}
