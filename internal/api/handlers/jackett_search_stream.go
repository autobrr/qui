// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/api/middleware"
	"github.com/autobrr/qui/internal/api/secretshapes"
	"github.com/autobrr/qui/internal/services/jackett"
)

type searchStreamLine struct {
	Type       string                  `json:"type"`
	IndexerIDs []int                   `json:"indexerIds,omitempty"`
	Results    []jackett.SearchResult  `json:"results,omitempty"`
	Response   *jackett.SearchResponse `json:"response,omitempty"`
	Error      string                  `json:"error,omitempty"`
}

func searchStreamError(err error) searchStreamLine {
	if _, ok := errors.AsType[*jackett.RateLimitError](err); ok {
		return searchStreamLine{Type: "error", Error: "Search rate limited"}
	}
	return searchStreamLine{Type: "error", Error: "Failed to search"}
}

func (h *JackettHandler) SearchStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		RespondError(w, http.StatusInternalServerError, "Streaming not supported")
		return
	}
	req, ok := decodeSearchRequest(w, r)
	if !ok {
		return
	}

	ctx := r.Context()
	lines := make(chan searchStreamLine, len(req.IndexerIDs)+2)
	send := func(line searchStreamLine) {
		select {
		case lines <- line:
		case <-ctx.Done():
		}
	}
	req.OnResults = func(indexerIDs []int, results []jackett.SearchResult) {
		send(searchStreamLine{Type: "results", IndexerIDs: indexerIDs, Results: results})
	}
	req.OnAllComplete = func(resp *jackett.SearchResponse, err error) {
		if err != nil {
			log.Error().Err(err).Str("query", req.Query).Msg("Failed to search Jackett")
			send(searchStreamError(err))
			return
		}
		send(searchStreamLine{Type: "done", Response: resp})
	}
	if err := h.service.SearchGeneric(ctx, &req); err != nil {
		respondSearchError(w, req.Query, err)
		return
	}

	w.Header().Set("Content-Type", "application/x-ndjson")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	flusher.Flush()

	audience := middleware.AudienceOf(r)
	timeout := time.NewTimer(searchAnswerTimeout)
	defer timeout.Stop()
	for {
		var line searchStreamLine
		select {
		case line = <-lines:
		case <-timeout.C:
			log.Error().Str("query", req.Query).Msg("Search timed out")
			line = searchStreamLine{Type: "error", Error: "Search timed out"}
		case <-ctx.Done():
			return
		}
		if err := secretshapes.Encoder.Write(w, audience, line); err != nil {
			log.Debug().Err(err).Msg("Search stream ended before the search finished")
			return
		}
		if _, err := io.WriteString(w, "\n"); err != nil {
			return
		}
		flusher.Flush()
		if line.Type != "results" {
			return
		}
	}
}
