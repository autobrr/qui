// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"net/http"
	"time"

	"github.com/rs/zerolog/log"
)

const failedAutomationsWindow = 24 * time.Hour

type failedBackupCounter interface {
	CountInstancesWithFailedBackup(ctx context.Context) (int, error)
}

type failedActivityCounter interface {
	CountFailedSince(ctx context.Context, since time.Time) (int, error)
}

type NavStatusHandler struct {
	backups     failedBackupCounter
	automations failedActivityCounter
}

func NewNavStatusHandler(backups failedBackupCounter, automations failedActivityCounter) *NavStatusHandler {
	return &NavStatusHandler{backups: backups, automations: automations}
}

type navFailure struct {
	Failed int `json:"failed"`
}

type navStatusResponse struct {
	Backups     navFailure `json:"backups"`
	Automations navFailure `json:"automations"`
}

func (h *NavStatusHandler) Get(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	backups, err := h.backups.CountInstancesWithFailedBackup(ctx)
	if err != nil {
		log.Error().Err(err).Msg("could not count the instances with a failed backup")
		RespondError(w, http.StatusInternalServerError, "Failed to read the navigation status")
		return
	}
	automations, err := h.automations.CountFailedSince(ctx, time.Now().UTC().Add(-failedAutomationsWindow))
	if err != nil {
		log.Error().Err(err).Msg("could not count the failed automation actions")
		RespondError(w, http.StatusInternalServerError, "Failed to read the navigation status")
		return
	}
	RespondJSON(w, r, http.StatusOK, navStatusResponse{
		Backups:     navFailure{Failed: backups},
		Automations: navFailure{Failed: automations},
	})
}
