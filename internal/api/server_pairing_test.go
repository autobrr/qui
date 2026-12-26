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

func TestPairingApprovalNeedsASignedInBrowser(t *testing.T) {
	rig := newPairingRig(t, "/")
	adminKey, _, err := rig.deps.AuthService.CreateAPIKey(t.Context(), "admin", models.AllPermissions(), nil)
	require.NoError(t, err)
	valid := `{"codeChallenge":"` + oauth2.S256ChallengeFromVerifier(oauth2.GenerateVerifier()) + `"}`

	for _, tc := range []struct {
		name, body string
		edit       func(*http.Request)
		want       int
	}{
		{"signed-in browser", valid, rig.asBrowser, http.StatusOK},
		{"no session", valid, func(req *http.Request) { req.Header.Set("X-Requested-With", "XMLHttpRequest") }, http.StatusForbidden},
		{"session without the X-Requested-With header", valid, func(req *http.Request) { req.AddCookie(rig.session) }, http.StatusForbidden},
		{"API key", valid, func(req *http.Request) { req.Header.Set("X-API-Key", adminKey) }, http.StatusForbidden},
		{"form content type", valid, func(req *http.Request) {
			rig.asBrowser(req)
			req.Header.Set("Content-Type", "text/plain")
		}, http.StatusUnsupportedMediaType},
		{"malformed body", `{"codeChallenge":`, rig.asBrowser, http.StatusBadRequest},
		{"plain challenge", `{"codeChallenge":"plain"}`, rig.asBrowser, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := rig.send(t, http.MethodPost, "/api/auth/pair/approve", tc.body, tc.edit)
			require.Equal(t, tc.want, rec.Code, rec.Body.String())
		})
	}
}

func TestPairingExchangeRefusals(t *testing.T) {
	rig := newPairingRig(t, "/")
	verifier := oauth2.GenerateVerifier()

	for name, body := range map[string]string{
		"malformed body": `{"code":`,
		"empty object":   `{}`,
		"unknown code":   `{"code":"` + oauth2.GenerateVerifier() + `","codeVerifier":"` + verifier + `"}`,
		"oversized body": `{"code":"` + strings.Repeat("a", 5<<10) + `"}`,
	} {
		t.Run(name, func(t *testing.T) {
			require.Equal(t, http.StatusBadRequest, rig.send(t, http.MethodPost, "/api/auth/pair/exchange", body, nil).Code)
		})
	}

	t.Run("wrong verifier spends the code", func(t *testing.T) {
		code := rig.approve(t, verifier, true)
		require.Equal(t, http.StatusBadRequest, rig.exchange(t, code, oauth2.GenerateVerifier()).Code)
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
