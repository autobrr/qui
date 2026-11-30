// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"bytes"
	"context"
	"errors"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/redact"
)

type heldPick func(ctx context.Context, instanceID int, form url.Values) ([]infohash.Hash, error)

func (h *Handler) handleRenameTorrent(w http.ResponseWriter, r *http.Request) {
	h.forwardUnlessHeld(w, r, h.heldHashes("hash"))
}

func (h *Handler) handleFilePrio(w http.ResponseWriter, r *http.Request) {
	h.forwardUnlessHeld(w, r, h.heldHashes("hash"))
}

func (h *Handler) handleRemoveCategories(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.readAndPassGate(w, r, removeCategoriesChange); !ok {
		return
	}
	h.proxy.ServeHTTP(w, r)
}

func (h *Handler) forwardUnlessHeld(w http.ResponseWriter, r *http.Request, pick heldPick) {
	body, err := bufferRequestBody(r)
	if err != nil {
		log.Warn().Err(err).Int("instanceId", GetInstanceIDFromContext(r.Context())).Str("path", redact.ProxyPath(r.URL.Path)).Msg("Failed to read request body")
		http.Error(w, "Failed to read request body", http.StatusInternalServerError)
		return
	}
	if h.refuseIfHeld(w, r, body, pick) {
		return
	}
	h.proxy.ServeHTTP(w, r)
}

func (h *Handler) readAndPassGate(w http.ResponseWriter, r *http.Request, changeFor func(url.Values) (qbittorrent.Change, bool)) ([]byte, bool) {
	body, err := bufferRequestBody(r)
	if err != nil {
		log.Warn().Err(err).Int("instanceId", GetInstanceIDFromContext(r.Context())).Str("path", redact.ProxyPath(r.URL.Path)).Msg("Failed to read request body")
		http.Error(w, "Failed to read request body", http.StatusInternalServerError)
		return nil, false
	}
	refused := h.gateRequest(w, r, body, h.syncManager.HasGateWork, func(ctx context.Context, instanceID int, form url.Values, actor qbittorrent.Actor) error {
		change, ok := changeFor(form)
		if !ok {
			return nil
		}
		return h.syncManager.PassGate(ctx, instanceID, change, actor)
	})
	return body, !refused
}

func (h *Handler) refuseIfHeld(w http.ResponseWriter, r *http.Request, body []byte, pick heldPick) bool {
	return h.gateRequest(w, r, body, h.syncManager.HasHolds, func(ctx context.Context, instanceID int, form url.Values, actor qbittorrent.Actor) error {
		requested, verifyErr := pick(ctx, instanceID, form)
		if verifyErr != nil {
			return &qbittorrent.HoldCheckError{Err: verifyErr}
		}
		heldErr, checkErr := h.syncManager.CheckHeld(ctx, instanceID, requested, actor)
		if checkErr != nil {
			return &qbittorrent.HoldCheckError{Err: checkErr}
		}
		return heldErr
	})
}

func (h *Handler) gateRequest(w http.ResponseWriter, r *http.Request, body []byte, active func(int) bool, check func(context.Context, int, url.Values, qbittorrent.Actor) error) bool {
	ctx := r.Context()
	instanceID := GetInstanceIDFromContext(ctx)
	if !active(instanceID) {
		return false
	}
	keyName := GetClientAPIKeyFromContext(ctx).ClientName
	logger := log.With().Int("instanceId", instanceID).Str("client", keyName).Str("path", redact.ProxyPath(r.URL.Path)).Logger()

	form, ok := bodyForm(r, body)
	if !ok {
		logger.Warn().Msg("Refused a proxied write that qui cannot read")
		http.Error(w, "qui cannot read the torrents of this request", http.StatusBadRequest)
		return true
	}
	err := check(ctx, instanceID, form, qbittorrent.Actor{Kind: qbittorrent.ActorClientProxy, KeyName: keyName})
	if err == nil {
		return false
	}
	if checkErr, ok := errors.AsType[*qbittorrent.HoldCheckError](err); ok {
		logger.Warn().Str("error", redact.String(checkErr.Err.Error())).Msg("Refused a proxied write because qui cannot check its torrents for a Transfer or a Share")
		http.Error(w, "qui cannot check whether a Transfer or a Share holds this torrent", http.StatusServiceUnavailable)
		return true
	}
	logger.Warn().Err(err).Msg("Refused a proxied write to a torrent that a Transfer or a Share holds")
	http.Error(w, err.Error(), http.StatusConflict)
	return true
}

func removeCategoriesChange(form url.Values) (qbittorrent.Change, bool) {
	var names []string
	for _, list := range form["categories"] {
		names = slices.AppendSeq(names, strings.SplitSeq(list, "\n"))
	}
	names = slices.DeleteFunc(names, func(name string) bool { return name == "" })
	if len(names) == 0 {
		return qbittorrent.Change{}, false
	}
	return qbittorrent.Change{Kind: qbittorrent.ChangeRemoveCategories, Categories: names}, true
}

func editCategoryChange(form url.Values) (qbittorrent.Change, bool) {
	hasSavePath := form.Has("savePath")
	hasDownloadPath := form.Has("downloadPathEnabled")
	if !hasSavePath && !hasDownloadPath {
		return qbittorrent.Change{}, false
	}
	return qbittorrent.Change{
		Kind:             qbittorrent.ChangeEditCategory,
		EditedCategory:   qbtForm(form).get("category"),
		Path:             qbtForm(form).get("savePath"),
		KeepSavePath:     !hasSavePath,
		EditDownloadPath: hasDownloadPath,
	}, true
}

func bodyForm(r *http.Request, body []byte) (url.Values, bool) {
	contentType := strings.ToLower(r.Header.Get("Content-Type"))
	switch {
	case strings.HasPrefix(contentType, "application/x-www-form-urlencoded"):
		values, err := url.ParseQuery(strings.ReplaceAll(string(body), ";", "%3B"))
		return values, err == nil
	case strings.HasPrefix(contentType, "multipart/form-data"):
		_, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil {
			return nil, false
		}
		form, err := multipart.NewReader(bytes.NewReader(body), params["boundary"]).ReadForm(int64(len(body)))
		if err != nil {
			return nil, false
		}
		defer func() { _ = form.RemoveAll() }()
		return form.Value, true
	}
	return url.Values{}, true
}

func (h *Handler) heldHashes(field string) heldPick {
	return func(ctx context.Context, instanceID int, form url.Values) ([]infohash.Hash, error) {
		var raws []string
		for _, list := range form[field] {
			if list == "all" {
				return h.instanceHashes(ctx, instanceID, func(*qbt.Torrent) bool { return true })
			}
			raws = slices.AppendSeq(raws, strings.SplitSeq(list, "|"))
		}
		return infohash.Unique(raws), nil
	}
}

func (h *Handler) instanceHashes(ctx context.Context, instanceID int, keep func(*qbt.Torrent) bool) ([]infohash.Hash, error) {
	torrents, err := h.syncManager.GetTorrentRefsFresh(ctx, instanceID, qbittorrent.TorrentRefFilter{WithHelperTorrents: true})
	if err != nil {
		return nil, err
	}
	var kept []*qbt.Torrent
	for _, torrent := range torrents {
		if keep(torrent) {
			kept = append(kept, torrent)
		}
	}
	return qbittorrent.TorrentHashes(kept).Hashes(), nil
}
