// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"cmp"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	internalqb "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/systemnotice"
)

func TestAutomationSettingsChecksGazelleKeyOnSave(t *testing.T) {
	const (
		accepted = `{"status":"success","response":{"username":"user"}}`
		rejected = `{"status":"failure","error":"invalid token"}`
	)
	tests := []struct {
		name         string
		method       string
		body         string
		reply        string
		wantStatus   int
		wantRequests int32
		wantText     string
		keyName      string
		wantStored   string
	}{
		{
			name:         "accepted key saves",
			method:       http.MethodPatch,
			body:         `{"gazelleEnabled":true,"orpheusApiKey":"good-key"}`,
			reply:        accepted,
			wantStatus:   http.StatusOK,
			wantRequests: 1,
			wantStored:   "good-key",
		},
		{
			name:         "rejected key fails the save",
			method:       http.MethodPatch,
			body:         `{"gazelleEnabled":true,"orpheusApiKey":"bad-key"}`,
			reply:        rejected,
			wantStatus:   http.StatusBadRequest,
			wantRequests: 1,
			wantText:     "OPS rejected the API key or this IP: invalid token",
		},
		{
			name:         "rejected key fails a put",
			method:       http.MethodPut,
			body:         `{"seasonPackCoverageThreshold":0.75,"gazelleEnabled":true,"redactedApiKey":"bad-key"}`,
			reply:        rejected,
			wantStatus:   http.StatusBadRequest,
			wantRequests: 1,
			wantText:     "RED rejected the API key or this IP",
			keyName:      models.GazelleKeyRedacted,
		},
		{
			name:         "one rejected key saves neither key",
			method:       http.MethodPatch,
			body:         `{"gazelleEnabled":true,"redactedApiKey":"bad-key","orpheusApiKey":"good-key"}`,
			reply:        rejected,
			wantStatus:   http.StatusBadRequest,
			wantRequests: 1,
			wantText:     "RED rejected the API key or this IP",
		},
		{
			name:       "disabled gazelle saves without a check",
			method:     http.MethodPatch,
			body:       `{"gazelleEnabled":false,"orpheusApiKey":"bad-key"}`,
			reply:      rejected,
			wantStatus: http.StatusOK,
		},
		{
			name:         "other tracker failure saves with a warning",
			method:       http.MethodPatch,
			body:         `{"gazelleEnabled":true,"orpheusApiKey":"good-key"}`,
			reply:        `{"status":"failure","error":"rate limit exceeded"}`,
			wantStatus:   http.StatusOK,
			wantRequests: 1,
			wantText:     "could not check the OPS API key",
			wantStored:   "good-key",
		},
		{
			name:       "tracker down saves with a warning",
			method:     http.MethodPatch,
			body:       `{"gazelleEnabled":true,"orpheusApiKey":"good-key"}`,
			wantStatus: http.StatusOK,
			wantText:   "could not check the OPS API key",
			wantStored: "good-key",
		},
		{
			name:       "placeholder and empty keys send no request",
			method:     http.MethodPatch,
			body:       `{"gazelleEnabled":true,"orpheusApiKey":"<redacted>","redactedApiKey":""}`,
			reply:      rejected,
			wantStatus: http.StatusOK,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var requests atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				requests.Add(1)
				if got := r.URL.Query().Get("action"); got != "index" {
					t.Errorf("action = %q, want index", got)
				}
				_, _ = w.Write([]byte(tt.reply))
			}))
			t.Cleanup(server.Close)
			if tt.reply == "" {
				server.Close()
			}

			store := newTestCrossSeedStore(t)
			svc := newCrossSeedService(t, crossseed.Parts{Sync: internalqb.NewSyncManager(nil, nil), CrossSeedStore: store, Settings: store, GazelleRoute: gazelleSiteAt(server.URL)})
			handler := &CrossSeedHandler{service: svc}

			req := httptest.NewRequestWithContext(t.Context(), tt.method, "/api/cross-seed/settings", strings.NewReader(tt.body))
			resp := httptest.NewRecorder()
			if tt.method == http.MethodPut {
				handler.UpdateAutomationSettings(resp, req)
			} else {
				handler.PatchAutomationSettings(resp, req)
			}

			require.Equal(t, tt.wantStatus, resp.Code, resp.Body.String())
			require.Equal(t, tt.wantRequests, requests.Load())
			var body struct {
				Error   string `json:"error"`
				Warning string `json:"warning"`
			}
			require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
			if tt.wantText == "" {
				require.Empty(t, body.Error+body.Warning)
			}
			require.Contains(t, body.Error+body.Warning, tt.wantText)

			keys, err := store.GetDecryptedGazelleAPIKeys(t.Context())
			require.NoError(t, err)
			require.Equal(t, tt.wantStored, keys.Keys[cmp.Or(tt.keyName, models.GazelleKeyOrpheus)])
		})
	}
}

func TestAutomationSettingsSaveChecksTheSubmittedKey(t *testing.T) {
	tests := []struct {
		method string
		body   string
	}{
		{method: http.MethodPut, body: `{"seasonPackCoverageThreshold":0.75,"gazelleEnabled":true,"orpheusApiKey":"submitted-key"}`},
		{method: http.MethodPatch, body: `{"orpheusApiKey":"submitted-key"}`},
	}
	for _, tt := range tests {
		t.Run(tt.method, func(t *testing.T) {
			var checked []string
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				checked = append(checked, r.Header.Get("Authorization"))
				_, _ = w.Write([]byte(`{"status":"success","response":{"username":"user"}}`))
			}))
			t.Cleanup(server.Close)
			store := newTestCrossSeedStore(t)
			_, err := store.UpsertSettings(t.Context(), &models.CrossSeedAutomationSettings{GazelleEnabled: true, OrpheusAPIKey: "stored-key"})
			require.NoError(t, err)
			svc := newCrossSeedService(t, crossseed.Parts{Sync: internalqb.NewSyncManager(nil, nil), CrossSeedStore: store, Settings: store, GazelleRoute: gazelleSiteAt(server.URL)})
			handler := &CrossSeedHandler{service: svc}

			req := httptest.NewRequestWithContext(t.Context(), tt.method, "/api/cross-seed/settings", strings.NewReader(tt.body))
			resp := httptest.NewRecorder()
			if tt.method == http.MethodPut {
				handler.UpdateAutomationSettings(resp, req)
			} else {
				handler.PatchAutomationSettings(resp, req)
			}

			require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
			require.Equal(t, []string{"submitted-key"}, checked)
		})
	}
}

func TestAutomationSettingsSaveClosesKeyRejectedNotice(t *testing.T) {
	tests := []struct {
		name     string
		body     string
		wantOpen bool
	}{
		{name: "new key passes the check", body: `{"gazelleEnabled":true,"orpheusApiKey":"good-key"}`},
		{name: "key cleared", body: `{"gazelleEnabled":true,"orpheusApiKey":""}`},
		{name: "RED/OPS off", body: `{"gazelleEnabled":false}`},
		{name: "unrelated save", body: `{"runIntervalMinutes":240}`, wantOpen: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"status":"success","response":{"username":"user"}}`))
			}))
			t.Cleanup(server.Close)
			store := newTestCrossSeedStore(t)
			_, err := store.UpsertSettings(t.Context(), &models.CrossSeedAutomationSettings{GazelleEnabled: true, OrpheusAPIKey: "old-key"})
			require.NoError(t, err)
			notices := systemnotice.New(nil)
			notices.Open(systemnotice.OrpheusKeyRejected, "rejected")
			svc := newCrossSeedService(t, crossseed.Parts{Sync: internalqb.NewSyncManager(nil, nil), CrossSeedStore: store, Settings: store, SystemNotices: notices, GazelleRoute: gazelleSiteAt(server.URL)})
			handler := &CrossSeedHandler{service: svc}

			req := httptest.NewRequestWithContext(t.Context(), http.MethodPatch, "/api/cross-seed/settings", strings.NewReader(tt.body))
			resp := httptest.NewRecorder()
			handler.PatchAutomationSettings(resp, req)

			require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
			require.Equal(t, tt.wantOpen, len(notices.List()) == 1)
		})
	}
}
