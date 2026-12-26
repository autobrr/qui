// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"errors"
	"net/http"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/api/middleware"
	"github.com/autobrr/qui/internal/api/shape"
	"github.com/autobrr/qui/internal/auth"
	"github.com/autobrr/qui/internal/models"
)

const (
	maxPairingBodySize = 4 << 10
	pairedKeyName      = "qui on iPhone"
)

type PairingStatus struct {
	Enabled bool `json:"enabled" desc:"False when authentication is disabled on the server"`
}

type PairingApproval struct {
	CodeChallenge  string `json:"codeChallenge" api:"required" desc:"S256 code challenge of the app: the unpadded base64url form of the SHA-256 hash of the code verifier"`
	ManageTorrents bool   `json:"manageTorrents" desc:"Give the API key Torrents write instead of Torrents read"`
}

type PairingCode struct {
	Code string `json:"code" desc:"Single-use code that expires after 60 seconds"`
}

type PairingExchange struct {
	Code         string `json:"code" api:"required"`
	CodeVerifier string `json:"codeVerifier" api:"required" desc:"The code verifier behind the approved code challenge"`
}

type PairedKey struct {
	APIKey            string `json:"apiKey" desc:"The API key (only shown once)"`
	CanManageTorrents bool   `json:"canManageTorrents"`
}

type requestLifetime struct{ context.Context }

func (requestLifetime) Value(any) any { return nil }

func (h *AuthHandler) loadApprovingSession(ctx context.Context, token string) (context.Context, error) {
	return h.sessionManager.Load(requestLifetime{ctx}, token)
}

func pairedKeyPermissions(manageTorrents bool) []models.Permission {
	torrents := models.LevelRead
	if manageTorrents {
		torrents = models.LevelWrite
	}
	return []models.Permission{
		{Area: models.AreaInstances, Level: models.LevelRead},
		{Area: models.AreaTorrents, Level: torrents},
	}
}

func (h *AuthHandler) GetPairingStatus(w http.ResponseWriter, r *http.Request, entry shape.IO[shape.None, PairingStatus]) {
	entry.Respond(w, r, http.StatusOK, PairingStatus{Enabled: !h.config.Live().IsAuthDisabled()})
}

func (h *AuthHandler) ApprovePairing(w http.ResponseWriter, r *http.Request, entry shape.IO[PairingApproval, PairingCode]) {
	if h.rejectIfAuthDisabled(w) || !requireJSON(w, r) {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxPairingBodySize)
	req, err := entry.ExactBody(r)
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	code, err := h.pairings.Approve(req.CodeChallenge, auth.Pairing{
		SessionToken:   h.sessionManager.Token(r.Context()),
		ManageTorrents: req.ManageTorrents,
	})
	if errors.Is(err, auth.ErrTooManyPairings) {
		RespondError(w, http.StatusTooManyRequests, "Too many pending connections, try again in a minute")
		return
	}
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid code challenge")
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	entry.Respond(w, r, http.StatusOK, PairingCode{Code: code})
}

func (h *AuthHandler) ExchangePairing(w http.ResponseWriter, r *http.Request, entry shape.IO[PairingExchange, PairedKey]) {
	if h.rejectIfAuthDisabled(w) || !requireJSON(w, r) {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxPairingBodySize)
	req, err := entry.ExactBody(r)
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid request body")
		return
	}

	pairing, ok := h.pairings.Redeem(req.Code, req.CodeVerifier)
	if ok {
		approver, err := h.loadApprovingSession(r.Context(), pairing.SessionToken)
		if err != nil {
			log.Error().Err(err).Msg("Failed to check the session that approved a pairing")
			RespondError(w, http.StatusInternalServerError, "Failed to create API key")
			return
		}
		ok = h.sessionManager.GetBool(approver, "authenticated") &&
			middleware.OIDCSessionAllowed(r.WithContext(approver), h.sessionManager, h.config)
	}
	if !ok {
		RespondError(w, http.StatusBadRequest, "Invalid or expired code")
		return
	}

	rawKey, _, err := h.authService.CreateAPIKey(r.Context(), pairedKeyName, pairedKeyPermissions(pairing.ManageTorrents), nil)
	if err != nil {
		log.Error().Err(err).Msg("Failed to create API key")
		RespondError(w, http.StatusInternalServerError, "Failed to create API key")
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	entry.Respond(w, r, http.StatusOK, PairedKey{APIKey: rawKey, CanManageTorrents: pairing.ManageTorrents})
}
