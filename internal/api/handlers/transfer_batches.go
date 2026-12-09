// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json/v2"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
)

type transferBatchRequest struct {
	transferChoices
	Hashes         []string                   `json:"hashes"`
	Targets        []BulkActionTarget         `json:"targets"`
	SelectAll      bool                       `json:"selectAll"`
	InstanceIDs    []int                      `json:"instanceIds"`
	Filters        *qbittorrent.FilterOptions `json:"filters"`
	Search         string                     `json:"search"`
	ExcludeHashes  []string                   `json:"excludeHashes"`
	ExcludeTargets []BulkActionTarget         `json:"excludeTargets"`
}

type transferBatchSkip struct {
	Kind     string `json:"kind"`
	Reason   string `json:"reason"`
	Torrents int    `json:"torrents"`
}

type transferBatch struct {
	ID               int64               `json:"id"`
	SourceInstanceID int                 `json:"sourceInstanceId"`
	TargetInstanceID int                 `json:"targetInstanceId"`
	Total            int                 `json:"total"`
	Planned          int                 `json:"planned"`
	Started          int                 `json:"started"`
	Transfers        int                 `json:"transfers"`
	Skipped          []transferBatchSkip `json:"skipped"`
	Running          bool                `json:"running"`
	Stopped          bool                `json:"stopped"`
	StartedAt        time.Time           `json:"startedAt"`
	EndedAt          *time.Time          `json:"endedAt"`
}

type transferBatchList struct {
	Boot    int64           `json:"boot"`
	Batches []transferBatch `json:"batches"`
}

type transferBatchSummary struct {
	Torrents     int          `json:"torrents"`
	Bytes        int64        `json:"bytes"`
	BytesKnown   bool         `json:"bytesKnown"`
	Way          transfer.Way `json:"way"`
	Free         int64        `json:"free"`
	FreeKnown    bool         `json:"freeKnown"`
	FreeAt       string       `json:"freeAt"`
	OtherFolders bool         `json:"otherFolders"`
	NoFileAccess bool         `json:"noFileAccess"`
	Linked       int          `json:"linkedTorrents"`
}

func batchOf(b transfer.Batch) transferBatch {
	out := transferBatch{ID: b.ID, SourceInstanceID: b.SourceInstanceID, TargetInstanceID: b.TargetInstanceID, Total: b.Total,
		Planned: b.Planned, Started: b.Started, Transfers: b.Transfers, Skipped: make([]transferBatchSkip, len(b.Skipped)),
		Running: b.Running, Stopped: b.Stopped, StartedAt: b.StartedAt}
	for i, skip := range b.Skipped {
		out.Skipped[i] = transferBatchSkip{Kind: string(skip.Kind), Reason: skip.Reason, Torrents: skip.Torrents}
	}
	if !b.EndedAt.IsZero() {
		out.EndedAt = &b.EndedAt
	}
	return out
}

func (h *TransfersHandler) readBatchRequest(w http.ResponseWriter, r *http.Request) (transfer.BatchRequest, bool) {
	var req transferBatchRequest
	if err := json.UnmarshalRead(r.Body, &req); err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid request body")
		return transfer.BatchRequest{}, false
	}
	if req.SourceInstanceID <= 0 || req.TargetInstanceID <= 0 {
		RespondError(w, http.StatusBadRequest, "sourceInstanceId and targetInstanceId are required")
		return transfer.BatchRequest{}, false
	}
	selection := BulkActionRequest{Hashes: req.Hashes, Targets: req.Targets, SelectAll: req.SelectAll, Filters: req.Filters, Search: req.Search,
		ExcludeHashes: req.ExcludeHashes, ExcludeTargets: req.ExcludeTargets, Action: "transfer"}
	scope := req.SourceInstanceID
	if req.SelectAll {
		if len(req.InstanceIDs) > 0 && !slices.Equal(req.InstanceIDs, []int{req.SourceInstanceID}) {
			RespondError(w, http.StatusBadRequest, "A Transfer batch takes the torrents of one instance, the source")
			return transfer.BatchRequest{}, false
		}
		scope, selection.InstanceIDs = allInstancesID, []int{req.SourceInstanceID}
	}
	if msg := torrentSelectionError(scope, selection); msg != "" {
		RespondError(w, http.StatusBadRequest, msg)
		return transfer.BatchRequest{}, false
	}
	targets, ok := resolveTorrentSelection(w, r, h.syncManager, scope, selection)
	if !ok {
		return transfer.BatchRequest{}, false
	}
	one, ok := req.request(w)
	if !ok {
		return transfer.BatchRequest{}, false
	}
	return transfer.BatchRequest{Request: one, Hashes: targets[req.SourceInstanceID]}, true
}

func (h *TransfersHandler) StartBatch(w http.ResponseWriter, r *http.Request) {
	req, ok := h.readBatchRequest(w, r)
	if !ok {
		return
	}
	b, err := h.service.StartBatch(r.Context(), req)
	switch {
	case errors.Is(err, transfer.ErrBatchRunning):
		RespondError(w, http.StatusConflict, err.Error())
	case err != nil:
		log.Error().Err(err).Msg("transfer: failed to start the Transfer batch")
		RespondError(w, http.StatusInternalServerError, "Failed to start the Transfer batch")
	default:
		RespondJSON(w, r, http.StatusAccepted, batchOf(b))
	}
}

func (h *TransfersHandler) BatchSummary(w http.ResponseWriter, r *http.Request) {
	req, ok := h.readBatchRequest(w, r)
	if !ok {
		return
	}
	summary, err := h.service.BatchSummary(r.Context(), req)
	if _, refused := errors.AsType[*transfer.RefusalError](err); refused {
		RespondError(w, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		log.Error().Err(err).Msg("transfer: failed to sum up the Transfer batch")
		RespondError(w, http.StatusInternalServerError, "Failed to sum up the Transfer batch")
		return
	}
	RespondJSON(w, r, http.StatusOK, transferBatchSummary{Torrents: summary.Torrents, Bytes: summary.Bytes, BytesKnown: summary.BytesKnown,
		Way: summary.Way, Free: summary.Free, FreeKnown: summary.FreeKnown, FreeAt: summary.FreeAt, OtherFolders: summary.OtherFolders,
		NoFileAccess: summary.NoFileAccess, Linked: summary.Linked})
}

func (h *TransfersHandler) Batches(w http.ResponseWriter, r *http.Request) {
	batches := h.service.Batches()
	res := transferBatchList{Boot: h.service.Boot(), Batches: make([]transferBatch, len(batches))}
	for i, b := range batches {
		res.Batches[i] = batchOf(b)
	}
	RespondJSON(w, r, http.StatusOK, res)
}

func batchID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(chi.URLParam(r, "batchID"), 10, 64)
	if err != nil {
		RespondError(w, http.StatusBadRequest, "Invalid Transfer batch id")
		return 0, false
	}
	return id, true
}

func respondBatchError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, transfer.ErrBatchNotFound):
		RespondError(w, http.StatusNotFound, "Transfer batch not found")
	case errors.Is(err, transfer.ErrBatchPlanning):
		RespondError(w, http.StatusConflict, err.Error())
	case err != nil:
		log.Error().Err(err).Msg("transfer: failed to act on the Transfer batch")
		RespondError(w, http.StatusInternalServerError, "Failed to act on the Transfer batch")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (h *TransfersHandler) StopBatch(w http.ResponseWriter, r *http.Request) {
	if id, ok := batchID(w, r); ok {
		respondBatchError(w, h.service.StopBatch(id))
	}
}

func (h *TransfersHandler) DismissBatch(w http.ResponseWriter, r *http.Request) {
	if id, ok := batchID(w, r); ok {
		respondBatchError(w, h.service.DismissBatch(id))
	}
}
