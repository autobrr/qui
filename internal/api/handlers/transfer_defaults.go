// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json/v2"
	"errors"
	"net/http"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/services/transfer"
)

type transferDefaults struct {
	TargetInstanceID   *int           `json:"targetInstanceId"`
	SavePath           string         `json:"savePath"`
	SavePathFromSource bool           `json:"savePathFromSource"`
	Category           string         `json:"category"`
	CategoryFromSource bool           `json:"categoryFromSource"`
	Tags               []string       `json:"tags"`
	TagsFromSource     bool           `json:"tagsFromSource"`
	LeaveCrossSeeds    bool           `json:"leaveCrossSeeds"`
	After              transfer.After `json:"after"`
	LeaveStopped       bool           `json:"leaveStopped"`
	Way                string         `json:"way"`
}

func transferDefaultsView(d transfer.Defaults) transferDefaults {
	view := transferDefaults{
		SavePath:           d.Placement.SavePath.Value(),
		SavePathFromSource: d.Placement.SavePath.IsFromSource(),
		Category:           d.Placement.Category.Value(),
		CategoryFromSource: d.Placement.Category.IsFromSource(),
		Tags:               d.Placement.Tags,
		TagsFromSource:     d.Placement.TagsFromSource,
		LeaveCrossSeeds:    d.LeaveCrossSeeds,
		After:              d.After,
		LeaveStopped:       d.LeaveStopped,
		Way:                d.Way,
	}
	if d.TargetInstanceID > 0 {
		view.TargetInstanceID = new(d.TargetInstanceID)
	}
	return view
}

func (h *TransfersHandler) Defaults(w http.ResponseWriter, r *http.Request) {
	defaults, err := h.store.Defaults(r.Context())
	if err != nil {
		log.Error().Err(err).Msg("transfer: failed to read the Transfer defaults")
		RespondError(w, http.StatusInternalServerError, "Failed to read the Transfer defaults")
		return
	}
	RespondJSON(w, r, http.StatusOK, transferDefaultsView(defaults))
}

func (h *TransfersHandler) SaveDefaults(w http.ResponseWriter, r *http.Request) {
	var body transferDefaults
	if err := json.UnmarshalRead(r.Body, &body); err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid request body")
		return
	}
	savePath, err := transfer.ParseSavePath(body.SavePath, body.SavePathFromSource)
	if err != nil {
		RespondError(w, http.StatusBadRequest, err.Error())
		return
	}
	category, err := transfer.ParseCategory(body.Category, body.CategoryFromSource)
	if err != nil {
		RespondError(w, http.StatusBadRequest, err.Error())
		return
	}
	defaults := transfer.Defaults{
		Placement:       transfer.PlacementRequest{SavePath: savePath, Category: category, Tags: body.Tags, TagsFromSource: body.TagsFromSource},
		LeaveCrossSeeds: body.LeaveCrossSeeds,
		After:           body.After,
		LeaveStopped:    body.LeaveStopped,
		Way:             body.Way,
	}
	if body.TargetInstanceID != nil {
		defaults.TargetInstanceID = *body.TargetInstanceID
	}
	err = h.store.SaveDefaults(r.Context(), defaults)
	switch {
	case errors.Is(err, transfer.ErrInvalidDefaults):
		RespondError(w, http.StatusBadRequest, err.Error())
		return
	case err != nil:
		log.Error().Err(err).Msg("transfer: failed to save the Transfer defaults")
		RespondError(w, http.StatusInternalServerError, "Failed to save the Transfer defaults")
		return
	}
	h.Defaults(w, r)
}
