// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"encoding/json/v2"
	"net/http"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/pkg/version"
)

type updateChannelStore interface {
	SetChannel(ctx context.Context, channel version.Channel) error
}

type updateChannelService interface {
	Channel() version.Channel
	SetChannel(channel version.Channel)
	CheckUpdates(ctx context.Context)
}

type UpdateChannelHandler struct {
	store        updateChannelStore
	service      updateChannelService
	buildChannel version.Channel
	saving       chan struct{}
}

func NewUpdateChannelHandler(store updateChannelStore, service updateChannelService, buildChannel version.Channel) *UpdateChannelHandler {
	return &UpdateChannelHandler{store: store, service: service, buildChannel: buildChannel, saving: make(chan struct{}, 1)}
}

type UpdateChannelRequest struct {
	Channel version.Channel `json:"channel"`
}

type UpdateChannelResponse struct {
	Channel      version.Channel `json:"channel"`
	BuildChannel version.Channel `json:"buildChannel"`
}

func (h *UpdateChannelHandler) Get(w http.ResponseWriter, r *http.Request) {
	RespondJSON(w, r, http.StatusOK, UpdateChannelResponse{Channel: h.service.Channel(), BuildChannel: h.buildChannel})
}

func (h *UpdateChannelHandler) Update(w http.ResponseWriter, r *http.Request) {
	var req UpdateChannelRequest
	if err := json.UnmarshalRead(r.Body, &req); err != nil || (req.Channel != version.ChannelStable && req.Channel != version.ChannelNightly) {
		RespondError(w, http.StatusBadRequest, "channel must be stable or nightly")
		return
	}
	if err := h.save(r.Context(), req.Channel); err != nil {
		log.Error().Err(err).Str("channel", string(req.Channel)).Msg("could not save the update channel")
		RespondError(w, http.StatusInternalServerError, "Failed to save the update channel")
		return
	}
	h.service.CheckUpdates(r.Context())
	RespondJSON(w, r, http.StatusOK, UpdateChannelResponse{Channel: req.Channel, BuildChannel: h.buildChannel})
}

func (h *UpdateChannelHandler) save(ctx context.Context, channel version.Channel) error {
	select {
	case h.saving <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-h.saving }()
	if err := h.store.SetChannel(ctx, channel); err != nil {
		return err
	}
	h.service.SetChannel(channel)
	return nil
}
