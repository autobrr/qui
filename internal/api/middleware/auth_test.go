// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alexedwards/scs/v2"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/api/ctxkeys"
	"github.com/autobrr/qui/internal/auth"
	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/domain"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func createUsedAPIKey(t *testing.T, db *database.DB) string {
	t.Helper()
	store := models.NewAPIKeyStore(db)
	rawKey, apiKey, err := store.Create(t.Context(), "test-key", models.AllPermissions(), nil)
	require.NoError(t, err)
	require.NoError(t, store.UpdateLastUsed(t.Context(), apiKey.ID))
	return rawKey
}

func TestIsAuthenticated_APIKeyHeaderAndSessionForbidden(t *testing.T) {
	ctx := t.Context()

	db := testdb.NewMigratedSQLite(t, "middleware-auth")

	authService := auth.NewService(db)
	sessionManager := scs.New()

	apiKeyValue := createUsedAPIKey(t, db)

	okHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("OK"))
	})

	authMiddleware := IsAuthenticated(authService, sessionManager, nil)
	handler := sessionManager.LoadAndSave(authMiddleware(okHandler))

	tests := []struct {
		name           string
		path           string
		apiKeyQuery    string
		apiKeyHeader   string
		expectedStatus int
	}{
		{
			name:           "endpoint with invalid X-API-Key header",
			path:           "/api/cross-seed/apply",
			apiKeyHeader:   "invalid-key",
			expectedStatus: http.StatusUnauthorized,
		},
		{
			name:           "query param without middleware is rejected",
			path:           "/api/torrents",
			apiKeyQuery:    apiKeyValue,
			expectedStatus: http.StatusForbidden,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			url := tt.path
			if tt.apiKeyQuery != "" {
				url += "?apikey=" + tt.apiKeyQuery
			}

			req := httptest.NewRequestWithContext(ctx, http.MethodPost, url, nil)
			if tt.apiKeyHeader != "" {
				req.Header.Set("X-API-Key", tt.apiKeyHeader)
			}

			resp := httptest.NewRecorder()
			handler.ServeHTTP(resp, req)

			assert.Equal(t, tt.expectedStatus, resp.Code, "unexpected status for %s", tt.name)
		})
	}
}

func TestIsAuthenticated_AuthDisabled(t *testing.T) {
	cfg := &domain.Config{AuthDisabled: true, IAcknowledgeThisIsABadIdea: true}

	var capturedUsername string
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capturedUsername, _ = r.Context().Value(ctxkeys.Username).(string)
		w.WriteHeader(http.StatusOK)
	})

	handler := IsAuthenticated(nil, nil, cfg)(inner)

	req := httptest.NewRequest(http.MethodGet, "/api/instances", nil)
	resp := httptest.NewRecorder()
	handler.ServeHTTP(resp, req)

	assert.Equal(t, http.StatusOK, resp.Code)
	assert.Equal(t, "admin", capturedUsername)
}

func TestIsAuthenticated_AuthDisabledRefusesWritesFromAnotherSite(t *testing.T) {
	cfg := &domain.Config{AuthDisabled: true, IAcknowledgeThisIsABadIdea: true}
	handler := IsAuthenticated(nil, nil, cfg)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	tests := []struct {
		name    string
		method  string
		headers map[string]string
		want    int
	}{
		{
			name:    "a form on another site",
			method:  http.MethodPost,
			headers: map[string]string{"Sec-Fetch-Site": "cross-site", "Origin": "https://other.example"},
			want:    http.StatusForbidden,
		},
		{
			name:    "a page on a sibling host",
			method:  http.MethodDelete,
			headers: map[string]string{"Sec-Fetch-Site": "same-site", "Origin": "https://other.qui.example"},
			want:    http.StatusForbidden,
		},
		{
			name:    "another site in a browser that sends only Origin",
			method:  http.MethodPut,
			headers: map[string]string{"Origin": "https://other.example"},
			want:    http.StatusForbidden,
		},
		{
			name:    "the web UI",
			method:  http.MethodPost,
			headers: map[string]string{"Sec-Fetch-Site": "same-origin", "Origin": "https://qui.example"},
			want:    http.StatusOK,
		},
		{
			name:    "the web UI behind a proxy that changes the Host",
			method:  http.MethodPost,
			headers: map[string]string{"Origin": "http://proxy.example", "X-Requested-With": "XMLHttpRequest"},
			want:    http.StatusOK,
		},
		{
			name:   "a script",
			method: http.MethodPost,
			want:   http.StatusOK,
		},
		{
			name:    "a read from another site",
			method:  http.MethodGet,
			headers: map[string]string{"Sec-Fetch-Site": "cross-site", "Origin": "https://other.example"},
			want:    http.StatusOK,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequestWithContext(t.Context(), tt.method, "https://qui.example/api/external-programs", nil)
			for name, value := range tt.headers {
				req.Header.Set(name, value)
			}
			resp := httptest.NewRecorder()
			handler.ServeHTTP(resp, req)

			assert.Equal(t, tt.want, resp.Code)
		})
	}
}

func TestRequireSetup_AuthDisabled(t *testing.T) {
	cfg := &domain.Config{AuthDisabled: true, IAcknowledgeThisIsABadIdea: true}

	inner := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("OK"))
	})

	handler := RequireSetup(nil, cfg)(inner)

	req := httptest.NewRequest(http.MethodGet, "/api/instances", nil)
	resp := httptest.NewRecorder()
	handler.ServeHTTP(resp, req)

	assert.Equal(t, http.StatusOK, resp.Code)
	assert.Equal(t, "OK", resp.Body.String())
}

func TestRequireSetup_BeforeFirstAccount(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "middleware-auth")
	inner := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	})
	handler := RequireSetup(auth.NewService(db), &domain.Config{})(inner)

	for _, tc := range []struct {
		method, path string
		want         int
	}{
		{http.MethodGet, "/api/themes", http.StatusTeapot},
		{http.MethodGet, "/qui/api/auth/pair", http.StatusTeapot},
		{http.MethodPost, "/qui/api/auth/pair/exchange", http.StatusPreconditionRequired},
	} {
		req := httptest.NewRequestWithContext(t.Context(), tc.method, tc.path, nil)
		resp := httptest.NewRecorder()
		handler.ServeHTTP(resp, req)
		assert.Equal(t, tc.want, resp.Code, "%s %s", tc.method, tc.path)
	}
}

func TestIsAuthenticated_AuthDisabledWithoutConfirmation(t *testing.T) {
	cfg := &domain.Config{AuthDisabled: true, IAcknowledgeThisIsABadIdea: false}

	db := testdb.NewMigratedSQLite(t, "middleware-auth")

	authService := auth.NewService(db)
	sessionManager := scs.New()

	inner := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	handler := sessionManager.LoadAndSave(IsAuthenticated(authService, sessionManager, cfg)(inner))

	req := httptest.NewRequest(http.MethodGet, "/api/instances", nil)
	resp := httptest.NewRecorder()
	handler.ServeHTTP(resp, req)

	assert.Equal(t, http.StatusForbidden, resp.Code)
}

func TestIsAuthenticatedRequiresRequestHeaderForCookieWrites(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "auth-middleware")
	authService := auth.NewService(db)
	rawKey := createUsedAPIKey(t, db)

	sessionManager := scs.New()
	handler := sessionManager.LoadAndSave(
		IsAuthenticated(authService, sessionManager, &domain.Config{})(
			http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }),
		),
	)

	loginRec := httptest.NewRecorder()
	sessionManager.LoadAndSave(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		sessionManager.Put(r.Context(), "authenticated", true)
		sessionManager.Put(r.Context(), "username", "alice")
	})).ServeHTTP(loginRec, httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/login", nil))
	cookies := loginRec.Result().Cookies()
	require.Len(t, cookies, 1)
	cookie := cookies[0]

	tests := []struct {
		name          string
		method        string
		cookie        bool
		apiKey        bool
		requestedWith bool
		want          int
	}{
		{name: "cookie GET without header", method: http.MethodGet, cookie: true, want: http.StatusOK},
		{name: "cookie POST without header", method: http.MethodPost, cookie: true, want: http.StatusForbidden},
		{name: "cookie PUT without header", method: http.MethodPut, cookie: true, want: http.StatusForbidden},
		{name: "cookie PATCH without header", method: http.MethodPatch, cookie: true, want: http.StatusForbidden},
		{name: "cookie DELETE without header", method: http.MethodDelete, cookie: true, want: http.StatusForbidden},
		{name: "cookie POST with header", method: http.MethodPost, cookie: true, requestedWith: true, want: http.StatusOK},
		{name: "API key POST without header", method: http.MethodPost, apiKey: true, want: http.StatusOK},
		{name: "API key and cookie POST without header", method: http.MethodPost, apiKey: true, cookie: true, want: http.StatusOK},
		{name: "no credentials POST", method: http.MethodPost, want: http.StatusForbidden},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequestWithContext(t.Context(), tt.method, "/api/instances", nil)
			if tt.cookie {
				req.AddCookie(cookie)
			}
			if tt.apiKey {
				req.Header.Set("X-API-Key", rawKey)
			}
			if tt.requestedWith {
				req.Header.Set("X-Requested-With", "XMLHttpRequest")
			}
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			assert.Equal(t, tt.want, rec.Code)
			if tt.cookie && tt.want == http.StatusForbidden {
				assert.Contains(t, rec.Body.String(), "X-Requested-With")
			}
		})
	}
}

func TestIsAuthenticatedRechecksOIDCAllowedUser(t *testing.T) {
	tests := []struct {
		name           string
		authMethod     string
		subject        string
		email          string
		allowedSubject string
		allowedEmail   string
		wantStatus     int
	}{
		{name: "unset allows existing session", authMethod: "oidc", subject: "someone", wantStatus: http.StatusOK},
		{name: "subject still allowed", authMethod: "oidc", subject: "abc-123", allowedSubject: "abc-123", wantStatus: http.StatusOK},
		{name: "verified email still allowed", authMethod: "oidc", subject: "abc-123", email: "me@example.com", allowedEmail: "ME@example.com", wantStatus: http.StatusOK},
		{name: "allowed subject changed", authMethod: "oidc", subject: "abc-123", allowedSubject: "other", wantStatus: http.StatusForbidden},
		{name: "switched from subject to email", authMethod: "oidc", subject: "abc-123", allowedEmail: "me@example.com", wantStatus: http.StatusForbidden},
		{name: "session from before the setting existed", authMethod: "oidc", allowedSubject: "abc-123", wantStatus: http.StatusForbidden},
		{name: "password session unaffected", authMethod: "password", allowedSubject: "abc-123", wantStatus: http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sm := scs.New()
			cfg := &domain.Config{OIDCAllowedSubject: tt.allowedSubject, OIDCAllowedEmail: tt.allowedEmail}

			ctx, err := sm.Load(t.Context(), "")
			require.NoError(t, err)
			sm.Put(ctx, "authenticated", true)
			sm.Put(ctx, "auth_method", tt.authMethod)
			if tt.subject != "" {
				sm.Put(ctx, "oidc_subject", tt.subject)
			}
			if tt.email != "" {
				sm.Put(ctx, "oidc_verified_email", tt.email)
			}
			token, _, err := sm.Commit(ctx)
			require.NoError(t, err)

			req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/instances", nil)
			req.AddCookie(&http.Cookie{Name: sm.Cookie.Name, Value: token})
			rec := httptest.NewRecorder()
			okHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
			sm.LoadAndSave(IsAuthenticated(nil, sm, cfg)(okHandler)).ServeHTTP(rec, req)

			require.Equal(t, tt.wantStatus, rec.Code)
			if tt.wantStatus == http.StatusForbidden {
				assert.Equal(t, "Unauthorized\n", rec.Body.String())
				ctx, err := sm.Load(t.Context(), token)
				require.NoError(t, err)
				assert.False(t, sm.GetBool(ctx, "authenticated"))
			}
		})
	}
}
