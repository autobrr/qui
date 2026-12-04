// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json/v2"
	"net/http"
	"time"

	"github.com/rs/zerolog/log"

	qbt "github.com/autobrr/go-qbittorrent"
)

const rulePreviewPrefix = "qui-preview-safe-to-delete-"

const rulePreviewCleanupTimeout = 10 * time.Second

type PreviewRuleRequest struct {
	Rule qbt.RSSAutoDownloadRule `json:"rule"`
}

func (h *RSSHandler) PreviewRule(w http.ResponseWriter, r *http.Request) {
	instanceID, err := parseInstanceID(w, r)
	if err != nil {
		return
	}

	var body PreviewRuleRequest
	if err := json.UnmarshalRead(r.Body, &body); err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	req := SetRuleRequest{Name: rulePreviewPrefix + rulePreviewSuffix(), Rule: body.Rule}
	if !h.restoreRSSRuleFeeds(w, r, instanceID, &req) {
		return
	}
	req.Rule.Enabled = false

	defer h.removePreviewRule(r.Context(), instanceID, req.Name)
	if err := h.syncManager.SetRSSRule(r.Context(), instanceID, req.Name, req.Rule); err != nil {
		respondPreviewFailure(w, err, instanceID, "SetRSSRule")
		return
	}
	articles, err := h.syncManager.GetRSSMatchingArticles(r.Context(), instanceID, req.Name)
	if err != nil {
		respondPreviewFailure(w, err, instanceID, "GetRSSMatchingArticles")
		return
	}

	RespondJSON(w, r, http.StatusOK, articles)
}

func rulePreviewSuffix() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func (h *RSSHandler) removePreviewRule(ctx context.Context, instanceID int, name string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), rulePreviewCleanupTimeout)
	defer cancel()
	if err := h.syncManager.RemoveRSSRule(ctx, instanceID, name); err != nil {
		log.Warn().Err(err).Int("instanceID", instanceID).Str("ruleName", name).Msg("failed to remove the temporary RSS preview rule")
	}
}

func respondPreviewFailure(w http.ResponseWriter, err error, instanceID int, operation string) {
	if respondIfInstanceDisabled(w, err, instanceID, operation) {
		return
	}
	log.Error().Err(err).Int("instanceID", instanceID).Msg("failed to preview RSS rule")
	RespondError(w, http.StatusInternalServerError, "Failed to preview RSS rule")
}
