// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json/v2"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	internalqbittorrent "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type fakeRSSRules struct {
	mu        sync.Mutex
	failMatch bool
	rules     map[string]qbt.RSSAutoDownloadRule
	calls     []string
	saved     []qbt.RSSAutoDownloadRule
}

func (f *fakeRSSRules) serve(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	name := r.Form.Get("ruleName")
	endpoint := strings.TrimPrefix(r.URL.Path, "/api/v2/rss/")
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, endpoint+" "+name)
	switch endpoint {
	case "setRule":
		var rule qbt.RSSAutoDownloadRule
		if err := json.Unmarshal([]byte(r.Form.Get("ruleDef")), &rule); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		f.rules[name] = rule
		f.saved = append(f.saved, rule)
	case "removeRule":
		delete(f.rules, name)
	case "matchingArticles":
		if _, ok := f.rules[name]; !ok || f.failMatch {
			http.Error(w, "Rule doesn't exist", http.StatusConflict)
			return
		}
		_, _ = w.Write([]byte(`{"Feed":["Show.S01E01.1080p.WEB-DL-GRP"]}`))
	default:
		http.NotFound(w, r)
	}
}

func newRulePreviewRouter(t *testing.T, fake *fakeRSSRules) (*chi.Mux, int) {
	t.Helper()
	stub := qbtstub.New(t, t.TempDir())
	front := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/v2/rss/") {
			fake.serve(w, r)
			return
		}
		stub.Config.Handler.ServeHTTP(w, r)
	}))
	t.Cleanup(front.Close)
	db := testdb.NewMigratedSQLite(t, t.Name())
	instanceStore, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	clientPool, err := internalqbittorrent.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clientPool.Close() })
	instance, err := instanceStore.Create(t.Context(), "seedbox", front.URL, "", "", nil, nil, false, new(false))
	require.NoError(t, err)

	router := chi.NewRouter()
	router.Route("/api/instances/{instanceID}/rss", NewRSSHandler(internalqbittorrent.NewSyncManager(clientPool, nil)).Routes)
	return router, instance.ID
}

func TestRulePreviewMatchesADisabledTemporaryRuleAndRemovesIt(t *testing.T) {
	for _, tt := range []struct {
		name      string
		failMatch bool
		status    int
		body      string
	}{
		{"the match answers", false, http.StatusOK, `{"Feed":["Show.S01E01.1080p.WEB-DL-GRP"]}`},
		{"the match fails", true, http.StatusInternalServerError, ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			fake := &fakeRSSRules{failMatch: tt.failMatch, rules: map[string]qbt.RSSAutoDownloadRule{"Mine": {Enabled: true}}}
			router, instanceID := newRulePreviewRouter(t, fake)

			rec := httptest.NewRecorder()
			body := `{"rule":{"enabled":true,"mustContain":"Show","affectedFeeds":["https://rss.example.invalid/feed.xml"]}}`
			router.ServeHTTP(rec, httptest.NewRequestWithContext(t.Context(), http.MethodPost, fmt.Sprintf("/api/instances/%d/rss/rule-preview", instanceID), strings.NewReader(body)))

			require.Equal(t, tt.status, rec.Code, rec.Body.String())
			if tt.body != "" {
				assert.JSONEq(t, tt.body, rec.Body.String())
			}
			fake.mu.Lock()
			defer fake.mu.Unlock()
			require.Len(t, fake.calls, 3, fake.calls)
			temp := strings.TrimPrefix(fake.calls[0], "setRule ")
			assert.True(t, strings.HasPrefix(temp, "qui-preview-safe-to-delete-"), temp)
			assert.Equal(t, []string{"setRule " + temp, "matchingArticles " + temp, "removeRule " + temp}, fake.calls)
			require.Len(t, fake.saved, 1)
			assert.False(t, fake.saved[0].Enabled)
			assert.Equal(t, "Show", fake.saved[0].MustContain)
			assert.Equal(t, []string{"https://rss.example.invalid/feed.xml"}, fake.saved[0].AffectedFeeds)
			assert.Equal(t, []string{"Mine"}, slices.Collect(maps.Keys(fake.rules)))
		})
	}
}
