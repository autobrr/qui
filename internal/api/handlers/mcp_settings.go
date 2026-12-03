// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"encoding/json/v2"
	"net/http"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
)

type mcpSettingsStore interface {
	Get(ctx context.Context) (models.MCPSettings, error)
	Set(ctx context.Context, settings models.MCPSettings) error
}

type MCPSettingsHandler struct {
	store mcpSettingsStore
}

func NewMCPSettingsHandler(store mcpSettingsStore) *MCPSettingsHandler {
	return &MCPSettingsHandler{store: store}
}

type MCPSettingsRequest struct {
	Enabled      *bool `json:"enabled"`
	AllowDeletes *bool `json:"allowDeletes"`
}

func (h *MCPSettingsHandler) Get(w http.ResponseWriter, r *http.Request) {
	settings, err := h.store.Get(r.Context())
	if err != nil {
		log.Error().Err(err).Msg("could not read the MCP settings")
		RespondError(w, http.StatusInternalServerError, "Failed to read the MCP settings")
		return
	}
	RespondJSON(w, r, http.StatusOK, settings)
}

func (h *MCPSettingsHandler) Update(w http.ResponseWriter, r *http.Request) {
	var req MCPSettingsRequest
	if err := json.UnmarshalRead(r.Body, &req); err != nil || (req.Enabled == nil && req.AllowDeletes == nil) {
		RespondError(w, http.StatusBadRequest, "give enabled, allowDeletes or both, as true or false")
		return
	}
	settings, err := h.store.Get(r.Context())
	if err != nil {
		log.Error().Err(err).Msg("could not read the MCP settings")
		RespondError(w, http.StatusInternalServerError, "Failed to read the MCP settings")
		return
	}
	if req.Enabled != nil {
		settings.Enabled = *req.Enabled
	}
	switch {
	case !settings.Enabled && req.Enabled == nil && req.AllowDeletes != nil && *req.AllowDeletes:
		RespondError(w, http.StatusBadRequest, "turn MCP on before Allow deletes")
		return
	case !settings.Enabled:
		settings.AllowDeletes = false
	case req.AllowDeletes != nil:
		settings.AllowDeletes = *req.AllowDeletes
	}
	if err := h.store.Set(r.Context(), settings); err != nil {
		log.Error().Err(err).Msg("could not save the MCP settings")
		RespondError(w, http.StatusInternalServerError, "Failed to save the MCP settings")
		return
	}
	RespondJSON(w, r, http.StatusOK, settings)
}
