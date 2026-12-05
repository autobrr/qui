// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json/v2"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/problemreport"
)

const maxReportPart = 16 << 20

type ProblemReportHandler struct {
	service *problemreport.Service
}

func NewProblemReportHandler(service *problemreport.Service) *ProblemReportHandler {
	return &ProblemReportHandler{service: service}
}

func (h *ProblemReportHandler) RequireReportsOn(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		enabled, err := h.service.Enabled(r.Context())
		switch {
		case err != nil:
			log.Error().Err(err).Msg("Problem report route refused")
			RespondError(w, http.StatusInternalServerError, err.Error())
		case !enabled:
			RespondError(w, http.StatusForbidden, problemreport.ReasonReportsOff)
		default:
			next.ServeHTTP(w, r)
		}
	})
}

type problemReportSwitch struct {
	Enabled *bool `json:"enabled"`
}

func (h *ProblemReportHandler) SetEnabled(w http.ResponseWriter, r *http.Request) {
	var body problemReportSwitch
	if err := json.UnmarshalRead(http.MaxBytesReader(w, r.Body, 1<<10), &body); err != nil || body.Enabled == nil {
		RespondError(w, http.StatusBadRequest, "the body must be JSON with enabled set to true or false")
		return
	}
	if err := h.service.SetEnabled(r.Context(), *body.Enabled); err != nil {
		log.Error().Err(err).Msg("Failed to switch Problem reports")
		RespondError(w, http.StatusInternalServerError, err.Error())
		return
	}
	RespondJSON(w, r, http.StatusOK, body)
}

func (h *ProblemReportHandler) Facts(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	req := problemreport.FactsRequest{StartedFrom: query.Get("startedFrom"), Hash: strings.TrimSpace(query.Get("hash"))}
	if req.StartedFrom == problemreport.StartedFromSearch {
		var err error
		if req.InstanceID, err = strconv.Atoi(query.Get("instanceId")); err != nil {
			RespondError(w, http.StatusBadRequest, "instanceId must be a number")
			return
		}
		indexerIDs, err := parseIDList(query.Get("indexerIds"))
		if err != nil {
			RespondError(w, http.StatusBadRequest, "indexerIds must be a comma-separated list of numbers")
			return
		}
		req.Search.SitePick = models.SitePick{IndexerIDs: indexerIDs, GazelleSites: splitList(query.Get("gazelleSites"))}
		req.Search.FindIndividualEpisodes = query.Get("findIndividualEpisodes") == "true"
	}

	facts, err := h.service.Facts(r.Context(), req)
	switch {
	case errors.Is(err, problemreport.ErrInvalidRequest):
		RespondError(w, http.StatusBadRequest, err.Error())
	case err != nil && mapCrossSeedErrorStatus(err) == http.StatusBadRequest:
		RespondError(w, http.StatusBadRequest, err.Error())
	case err != nil:
		log.Error().Err(err).Str("startedFrom", req.StartedFrom).Msg("Failed to read the Problem report facts")
		RespondError(w, http.StatusInternalServerError, "read the facts: "+err.Error())
	default:
		RespondJSON(w, r, http.StatusOK, facts)
	}
}

func (h *ProblemReportHandler) Send(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxReportPart+problemreport.MaxImageSize+1<<20)
	reader, err := r.MultipartReader()
	if err != nil {
		RespondError(w, http.StatusBadRequest, "the body must be multipart/form-data")
		return
	}

	var report *problemreport.Report
	var image *problemreport.Image
	shown := problemreport.Sender{Anonymous: true}
	for {
		part, err := reader.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			RespondError(w, http.StatusBadRequest, "read the body: "+err.Error())
			return
		}
		switch part.FormName() {
		case "report":
			limited := &io.LimitedReader{R: part, N: maxReportPart + 1}
			decoded, err := problemreport.DecodeReport(limited)
			if limited.N == 0 {
				RespondError(w, http.StatusRequestEntityTooLarge, problemreport.ReasonTooLarge)
				return
			}
			if err != nil {
				RespondError(w, http.StatusBadRequest, err.Error())
				return
			}
			report = &decoded
		case "image":
			data, err := io.ReadAll(io.LimitReader(part, problemreport.MaxImageSize+1))
			if err != nil {
				RespondError(w, http.StatusBadRequest, "read the image: "+err.Error())
				return
			}
			image = &problemreport.Image{Data: data, ContentType: part.Header.Get("Content-Type")}
		case "sender":
			if err := json.UnmarshalRead(part, &shown); err != nil {
				RespondError(w, http.StatusBadRequest, "the sender is not valid JSON: "+err.Error())
				return
			}
		}
	}
	if report == nil {
		RespondError(w, http.StatusBadRequest, "the report part is required")
		return
	}

	sent, err := h.service.Send(r.Context(), *report, image, shown)
	var refusal *problemreport.RefusalError
	switch {
	case errors.As(err, &refusal):
		RespondError(w, refusal.Status, refusal.Reason)
	case errors.Is(err, problemreport.ErrInvalidRequest):
		RespondError(w, http.StatusBadRequest, err.Error())
	case err != nil:
		log.Error().Err(err).Msg("Failed to send a Problem report")
		RespondError(w, http.StatusInternalServerError, "send the report: "+err.Error())
	default:
		RespondJSON(w, r, http.StatusCreated, sent)
	}
}

func (h *ProblemReportHandler) SentReports(w http.ResponseWriter, r *http.Request) {
	list := h.service.SentReports
	if r.URL.Query().Get("stored") == "true" {
		list = h.service.StoredSentReports
	}
	reports, err := list(r.Context())
	if err != nil {
		log.Error().Err(err).Msg("Failed to list Sent reports")
		RespondError(w, http.StatusInternalServerError, "list the sent reports: "+err.Error())
		return
	}
	RespondJSON(w, r, http.StatusOK, reports)
}

func (h *ProblemReportHandler) Delete(w http.ResponseWriter, r *http.Request) {
	err := h.service.Delete(r.Context(), chi.URLParam(r, "id"))
	if refusal, ok := errors.AsType[*problemreport.RefusalError](err); ok {
		RespondError(w, refusal.Status, refusal.Reason)
		return
	}
	switch {
	case errors.Is(err, problemreport.ErrNotFound):
		RespondError(w, http.StatusNotFound, err.Error())
	case err != nil:
		log.Error().Err(err).Msg("Failed to delete a Problem report")
		RespondError(w, http.StatusInternalServerError, "delete the report: "+err.Error())
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (h *ProblemReportHandler) Sender(w http.ResponseWriter, r *http.Request) {
	sender, err := h.service.Sender(r.Context())
	if err != nil {
		log.Error().Err(err).Msg("Failed to read the Problem report Sender")
		RespondError(w, http.StatusInternalServerError, "read the sender: "+err.Error())
		return
	}
	RespondJSON(w, r, http.StatusOK, sender)
}

func (h *ProblemReportHandler) StartSignIn(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Provider string `json:"provider"`
	}
	if err := json.UnmarshalRead(http.MaxBytesReader(w, r.Body, 1<<10), &req); err != nil {
		RespondError(w, http.StatusBadRequest, "the body must be JSON with a provider")
		return
	}
	url, err := h.service.StartSignIn(r.Context(), req.Provider)
	if refusal, ok := errors.AsType[*problemreport.RefusalError](err); ok {
		RespondError(w, refusal.Status, refusal.Reason)
		return
	}
	switch {
	case errors.Is(err, problemreport.ErrInvalidRequest):
		RespondError(w, http.StatusBadRequest, err.Error())
	case err != nil:
		log.Error().Err(err).Msg("Failed to start a Problem report sign-in")
		RespondError(w, http.StatusInternalServerError, "start the sign-in: "+err.Error())
	default:
		RespondJSON(w, r, http.StatusOK, map[string]string{"url": url})
	}
}

func (h *ProblemReportHandler) SignInState(w http.ResponseWriter, r *http.Request) {
	RespondJSON(w, r, http.StatusOK, h.service.SignInState())
}

func (h *ProblemReportHandler) SignOut(w http.ResponseWriter, r *http.Request) {
	if err := h.service.SignOut(r.Context()); err != nil {
		log.Error().Err(err).Msg("Failed to sign out of Problem reports")
		RespondError(w, http.StatusInternalServerError, "sign out: "+err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func splitList(raw string) []string {
	values := []string{}
	for value := range strings.SplitSeq(raw, ",") {
		if value = strings.TrimSpace(value); value != "" {
			values = append(values, value)
		}
	}
	return values
}

func parseIDList(raw string) ([]int, error) {
	var ids []int
	for _, value := range splitList(raw) {
		id, err := strconv.Atoi(value)
		if err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, nil
}
