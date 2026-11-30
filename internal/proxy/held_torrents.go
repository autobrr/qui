// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"bytes"
	"context"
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

type heldTorrents interface {
	qbittorrent.TorrentHolds
	HoldsAny(instanceID int) bool
}

type heldPick func(ctx context.Context, instanceID int, form url.Values) ([]infohash.Hash, error)

func (h *Handler) SetHeldTorrents(held heldTorrents) {
	h.held = held
}

func (h *Handler) handleRenameTorrent(w http.ResponseWriter, r *http.Request) {
	h.forwardUnlessHeld(w, r, h.heldHashes("hash"))
}

func (h *Handler) handleFilePrio(w http.ResponseWriter, r *http.Request) {
	h.forwardUnlessHeld(w, r, h.heldHashes("hash"))
}

func (h *Handler) handleRemoveCategories(w http.ResponseWriter, r *http.Request) {
	h.forwardUnlessHeld(w, r, h.heldCategories("categories"))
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

func (h *Handler) refuseIfHeld(w http.ResponseWriter, r *http.Request, body []byte, pick heldPick) bool {
	ctx := r.Context()
	instanceID := GetInstanceIDFromContext(ctx)
	if h.held == nil || !h.held.HoldsAny(instanceID) {
		return false
	}
	logger := log.With().Int("instanceId", instanceID).Str("client", GetClientAPIKeyFromContext(ctx).ClientName).Str("path", redact.ProxyPath(r.URL.Path)).Logger()

	form, ok := bodyForm(r, body)
	if !ok {
		logger.Warn().Msg("Refused a proxied write that qui cannot read")
		http.Error(w, "qui cannot read the torrents of this request", http.StatusBadRequest)
		return true
	}
	requested, verifyErr := pick(ctx, instanceID, form)
	var heldErr error
	if verifyErr == nil {
		heldErr, verifyErr = h.syncManager.CheckHeld(ctx, h.held, instanceID, requested)
	}
	switch {
	case heldErr != nil:
		logger.Warn().Err(heldErr).Msg("Refused a proxied write to a torrent that a Transfer or a Share holds")
		http.Error(w, heldErr.Error(), http.StatusConflict)
	case verifyErr != nil:
		logger.Warn().Str("error", redact.String(verifyErr.Error())).Msg("Refused a proxied write because qui cannot check its torrents for a Transfer or a Share")
		http.Error(w, "qui cannot check whether a Transfer or a Share holds this torrent", http.StatusServiceUnavailable)
	default:
		return false
	}
	return true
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

func (h *Handler) heldCategories(field string) heldPick {
	return func(ctx context.Context, instanceID int, form url.Values) ([]infohash.Hash, error) {
		return h.categoryHashes(ctx, instanceID, form[field], false)
	}
}

func (h *Handler) heldCategoryPaths(ctx context.Context, instanceID int, form url.Values) ([]infohash.Hash, error) {
	if !form.Has("savePath") && !form.Has("downloadPathEnabled") {
		return nil, nil
	}
	return h.categoryHashes(ctx, instanceID, form["category"], true)
}

func (h *Handler) categoryHashes(ctx context.Context, instanceID int, lists []string, autoManagedOnly bool) ([]infohash.Hash, error) {
	var names []string
	for _, list := range lists {
		names = slices.AppendSeq(names, strings.SplitSeq(list, "\n"))
	}
	names = slices.DeleteFunc(names, func(name string) bool { return name == "" })
	if len(names) == 0 {
		return nil, nil
	}
	return h.instanceHashes(ctx, instanceID, func(t *qbt.Torrent) bool {
		return (t.AutoManaged || !autoManagedOnly) && slices.ContainsFunc(names, func(name string) bool {
			return t.Category == name || strings.HasPrefix(t.Category, name+"/")
		})
	})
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
