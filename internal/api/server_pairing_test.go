// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"

	"github.com/autobrr/qui/internal/api/handlers"
	"github.com/autobrr/qui/internal/models"
)

type pairingRig struct {
	router  http.Handler
	deps    *Dependencies
	base    string
	session *http.Cookie
}

func newPairingRig(t *testing.T, base string) *pairingRig {
	t.Helper()
	deps := newTestDependencies(t)
	deps.Config.Config.BaseURL = base
	router, err := NewServer(deps).Handler()
	require.NoError(t, err)
	rig := &pairingRig{router: router, deps: deps, base: strings.TrimSuffix(base, "/")}
	login := rig.send(t, http.MethodPost, "/api/auth/login", `{"username":"test-user","password":"password123"}`, nil)
	require.Equal(t, http.StatusOK, login.Code, login.Body.String())
	require.Len(t, login.Result().Cookies(), 1)
	rig.session = login.Result().Cookies()[0]
	return rig
}

func (rig *pairingRig) send(t *testing.T, method, path, body string, edit func(*http.Request)) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequestWithContext(t.Context(), method, rig.base+path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if edit != nil {
		edit(req)
	}
	rec := httptest.NewRecorder()
	rig.router.ServeHTTP(rec, req)
	return rec
}

func (rig *pairingRig) asBrowser(req *http.Request) {
	req.AddCookie(rig.session)
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
}

func (rig *pairingRig) approve(t *testing.T, verifier string, manageTorrents bool) string {
	t.Helper()
	body := `{"codeChallenge":"` + oauth2.S256ChallengeFromVerifier(verifier) + `","manageTorrents":` + strconv.FormatBool(manageTorrents) + `}`
	rec := rig.send(t, http.MethodPost, "/api/auth/pair/approve", body, rig.asBrowser)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, "no-store", rec.Header().Get("Cache-Control"))
	var approved handlers.PairingCode
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &approved))
	require.Len(t, approved.Code, 43)
	return approved.Code
}

func (rig *pairingRig) exchange(t *testing.T, code, verifier string) *httptest.ResponseRecorder {
	t.Helper()
	return rig.send(t, http.MethodPost, "/api/auth/pair/exchange", `{"code":"`+code+`","codeVerifier":"`+verifier+`"}`, nil)
}

func (rig *pairingRig) keys(t *testing.T) []*models.APIKey {
	t.Helper()
	keys, err := rig.deps.AuthService.ListAPIKeys(t.Context())
	require.NoError(t, err)
	return keys
}

func TestPairingGivesTheAppAKeyThatSettingsCanRevoke(t *testing.T) {
	for _, tc := range []struct {
		name, base  string
		manage      bool
		torrents    models.PermissionLevel
		writeStatus int
	}{
		{"view only", "/", false, models.LevelRead, http.StatusForbidden},
		{"torrent management under a base URL", "/qui/", true, models.LevelWrite, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newPairingRig(t, tc.base)
			status := rig.send(t, http.MethodGet, "/api/auth/pair", "", nil)
			require.Equal(t, http.StatusOK, status.Code)
			require.JSONEq(t, `{"enabled":true}`, status.Body.String())

			verifier := oauth2.GenerateVerifier()
			code := rig.approve(t, verifier, tc.manage)
			require.Empty(t, rig.keys(t), "an approval alone creates no key")

			rec := rig.exchange(t, code, verifier)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.Equal(t, "no-store", rec.Header().Get("Cache-Control"))
			var paired handlers.PairedKey
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &paired))
			require.Equal(t, tc.manage, paired.CanManageTorrents)

			keys := rig.keys(t)
			require.Len(t, keys, 1)
			require.Empty(t, keys[0].InstanceIDs)
			require.Equal(t, []models.Permission{
				{Area: models.AreaInstances, Level: models.LevelRead},
				{Area: models.AreaTorrents, Level: tc.torrents},
			}, keys[0].Permissions)

			withKey := func(req *http.Request) { req.Header.Set("X-API-Key", paired.APIKey) }
			require.Equal(t, http.StatusOK, rig.send(t, http.MethodGet, "/api/instances", "", withKey).Code)
			require.Equal(t, tc.writeStatus, rig.send(t, http.MethodPost, "/api/instances/1/torrents/bulk-action", "{}", withKey).Code)
			require.Equal(t, http.StatusForbidden, rig.send(t, http.MethodPost, "/api/instances", "{}", withKey).Code)

			require.Equal(t, http.StatusBadRequest, rig.exchange(t, code, verifier).Code, "a used code gives nothing")
			require.Len(t, rig.keys(t), 1)

			revoked := rig.send(t, http.MethodDelete, "/api/api-keys/"+strconv.Itoa(keys[0].ID), "", rig.asBrowser)
			require.Equal(t, http.StatusOK, revoked.Code, revoked.Body.String())
			require.Equal(t, http.StatusUnauthorized, rig.send(t, http.MethodGet, "/api/instances", "", withKey).Code)
		})
	}
}

func TestPairingApprovalNeedsASmallJSONBody(t *testing.T) {
	rig := newPairingRig(t, "/")
	valid := `{"codeChallenge":"` + oauth2.S256ChallengeFromVerifier(oauth2.GenerateVerifier()) + `"}`

	for _, tc := range []struct {
		name, contentType, body string
		want                    int
	}{
		{"valid body", "application/json", valid, http.StatusOK},
		{"text content type", "text/plain", valid, http.StatusUnsupportedMediaType},
		{"over 4 KiB", "application/json", valid + strings.Repeat(" ", 4<<10), http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := rig.send(t, http.MethodPost, "/api/auth/pair/approve", tc.body, func(req *http.Request) {
				rig.asBrowser(req)
				req.Header.Set("Content-Type", tc.contentType)
			})
			require.Equal(t, tc.want, rec.Code, rec.Body.String())
		})
	}
}

func TestPairingExchangeRefusals(t *testing.T) {
	rig := newPairingRig(t, "/")
	verifier := oauth2.GenerateVerifier()

	t.Run("valid code in a body over 4 KiB", func(t *testing.T) {
		body := `{"code":"` + rig.approve(t, verifier, true) + `","codeVerifier":"` + verifier + `"}` + strings.Repeat(" ", 4<<10)
		require.Equal(t, http.StatusBadRequest, rig.send(t, http.MethodPost, "/api/auth/pair/exchange", body, nil).Code)
	})

	t.Run("the challenge as the verifier spends the code", func(t *testing.T) {
		code := rig.approve(t, verifier, true)
		require.Equal(t, http.StatusBadRequest, rig.exchange(t, code, oauth2.S256ChallengeFromVerifier(verifier)).Code)
		require.Equal(t, http.StatusBadRequest, rig.exchange(t, code, verifier).Code)
	})

	t.Run("sign-out voids the code", func(t *testing.T) {
		code := rig.approve(t, verifier, true)
		require.Equal(t, http.StatusOK, rig.send(t, http.MethodPost, "/api/auth/logout", "", rig.asBrowser).Code)
		require.Equal(t, http.StatusBadRequest, rig.exchange(t, code, verifier).Code)
	})

	require.Empty(t, rig.keys(t))
}

func TestPairingIsOffWhenAuthIsDisabled(t *testing.T) {
	deps := newTestDependencies(t)
	deps.Config.Config.AuthDisabled = true
	deps.Config.Config.IAcknowledgeThisIsABadIdea = true
	deps.Config.Config.AuthDisabledAllowedCIDRs = []string{"192.0.2.0/24"}
	router, err := NewServer(deps).Handler()
	require.NoError(t, err)
	rig := &pairingRig{router: router, deps: deps}

	status := rig.send(t, http.MethodGet, "/api/auth/pair", "", nil)
	require.Equal(t, http.StatusOK, status.Code)
	require.JSONEq(t, `{"enabled":false}`, status.Body.String())

	verifier := oauth2.GenerateVerifier()
	approve := `{"codeChallenge":"` + oauth2.S256ChallengeFromVerifier(verifier) + `"}`
	require.Equal(t, http.StatusForbidden, rig.send(t, http.MethodPost, "/api/auth/pair/approve", approve, nil).Code)
	require.Equal(t, http.StatusForbidden, rig.exchange(t, oauth2.GenerateVerifier(), verifier).Code)
}

func TestPairingExchangeRechecksOIDCAllowedUser(t *testing.T) {
	for _, tc := range []struct {
		name, authMethod, allowedAtExchange string
		wantStatus, wantKeys                int
	}{
		{"subject still allowed", "oidc", "approver", http.StatusOK, 1},
		{"allowed subject changed", "oidc", "someone-else", http.StatusBadRequest, 0},
		{"password session unaffected", "password", "someone-else", http.StatusOK, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newPairingRig(t, "/")
			sessions, config := rig.deps.SessionManager, rig.deps.Config.Config
			config.OIDCAllowedSubject = "approver"
			config.Publish()

			ctx, err := sessions.Load(t.Context(), rig.session.Value)
			require.NoError(t, err)
			sessions.Put(ctx, "auth_method", tc.authMethod)
			if tc.authMethod == "oidc" {
				sessions.Put(ctx, "oidc_subject", "approver")
			}
			_, _, err = sessions.Commit(ctx)
			require.NoError(t, err)

			verifier := oauth2.GenerateVerifier()
			code := rig.approve(t, verifier, true)
			config.OIDCAllowedSubject = tc.allowedAtExchange
			config.Publish()

			rec := rig.exchange(t, code, verifier)
			require.Equal(t, tc.wantStatus, rec.Code, rec.Body.String())
			require.Len(t, rig.keys(t), tc.wantKeys)
			if tc.wantStatus == http.StatusOK {
				return
			}
			require.JSONEq(t, `{"error":"Invalid or expired code"}`, rec.Body.String())

			config.OIDCAllowedSubject = "approver"
			config.Publish()
			require.Equal(t, http.StatusBadRequest, rig.exchange(t, code, verifier).Code, "restoring access does not revive the code")
			require.Empty(t, rig.keys(t))
		})
	}
}
