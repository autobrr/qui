// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"bytes"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/autobrr/qui/internal/qbittorrent"
)

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

func (h *Handler) forwardWithFolderCleanup(w http.ResponseWriter, r *http.Request, write admittedWrite) {
	ctx := r.Context()
	instanceID := GetInstanceIDFromContext(ctx)
	var folders qbittorrent.FolderCleanupBatch
	if write.change != nil && urlEncoded(r) {
		folders = h.syncManager.PrepareProxiedFolderCleanup(ctx, instanceID, *write.change)
	}
	rec := &statusRecorder{ResponseWriter: w}
	r.Body = io.NopCloser(bytes.NewReader(write.body))
	h.proxy.ServeHTTP(rec, r)
	if rec.status == http.StatusOK && folders.Queue() {
		h.syncManager.HintMainDataRefresh(instanceID, "proxy_folder_cleanup")
	}
}

type qbtForm url.Values

func (f qbtForm) get(key string) string {
	if v := f[key]; len(v) > 0 {
		return v[len(v)-1]
	}
	return ""
}

func parseQBTForm(r *http.Request, body []byte) (qbtForm, bool) {
	if !urlEncoded(r) {
		return nil, false
	}
	values, err := url.ParseQuery(string(body))
	if err != nil {
		return nil, false
	}
	return qbtForm(values), true
}

func urlEncoded(r *http.Request) bool {
	return r.Method == http.MethodPost &&
		strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "application/x-www-form-urlencoded")
}

func splitHashes(list string) []string {
	return strings.Split(list, "|")
}

func (h *Handler) handleSetCategory(w http.ResponseWriter, r *http.Request) {
	h.forwardAdmitted(w, r, setCategoryChange)
}

func (h *Handler) handleSetAutoManagement(w http.ResponseWriter, r *http.Request) {
	h.forwardAdmitted(w, r, autoManagementChange)
}

func (h *Handler) handleEditCategory(w http.ResponseWriter, r *http.Request) {
	h.forwardAdmitted(w, r, editCategoryChange)
}

func (h *Handler) handleSetSavePath(w http.ResponseWriter, r *http.Request) {
	h.forwardAdmitted(w, r, pathChange(qbittorrent.ChangeSetSavePath))
}

func (h *Handler) handleSetDownloadPath(w http.ResponseWriter, r *http.Request) {
	h.forwardAdmitted(w, r, pathChange(qbittorrent.ChangeSetDownloadPath))
}
