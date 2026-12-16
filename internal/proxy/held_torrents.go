// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"bytes"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/redact"
)

type changeParse func(form qbtForm) (change qbittorrent.Change, changes bool, err error)

type admittedWrite struct {
	body    []byte
	form    qbtForm
	change  *qbittorrent.Change
	release func()
}

func (h *Handler) handleRenameTorrent(w http.ResponseWriter, r *http.Request) {
	h.forwardAdmitted(w, r, hashChange(qbittorrent.ChangeRenameTorrent))
}

func (h *Handler) handleFilePrio(w http.ResponseWriter, r *http.Request) {
	h.forwardAdmitted(w, r, hashChange(qbittorrent.ChangeFilePriority))
}

func (h *Handler) handleRemoveCategories(w http.ResponseWriter, r *http.Request) {
	h.forwardAdmitted(w, r, removeCategoriesChange)
}

func (h *Handler) handleSetPreferences(w http.ResponseWriter, r *http.Request) {
	h.forwardAdmitted(w, r, preferencesChange)
}

func (h *Handler) forwardAdmitted(w http.ResponseWriter, r *http.Request, parse changeParse) {
	body, err := bufferRequestBody(r)
	if err != nil {
		log.Warn().Err(err).Int("instanceId", GetInstanceIDFromContext(r.Context())).Str("path", redact.ProxyPath(r.URL.Path)).Msg("Failed to read request body")
		http.Error(w, "Failed to read request body", http.StatusInternalServerError)
		return
	}
	write, ok := h.admitWrite(w, r, body, parse)
	if !ok {
		return
	}
	defer write.release()
	h.forwardWithFolderCleanup(w, r, write)
}

func (h *Handler) admitWrite(w http.ResponseWriter, r *http.Request, body []byte, parse changeParse) (admittedWrite, bool) {
	ctx := r.Context()
	instanceID := GetInstanceIDFromContext(ctx)
	keyName := GetClientAPIKeyFromContext(ctx).ClientName
	logger := log.With().Int("instanceId", instanceID).Str("client", keyName).Str("path", redact.ProxyPath(r.URL.Path)).Logger()
	write := admittedWrite{body: body, release: func() {}}

	var change qbittorrent.Change
	var changes bool
	form, readable := bodyForm(r, body)
	var parseErr error
	if readable {
		write.form = qbtForm(form)
		change, changes, parseErr = parse(write.form)
	}
	if !readable || parseErr != nil {
		_, release, err := h.syncManager.LockWrites(ctx, []int{instanceID}, qbittorrent.Actor{Kind: qbittorrent.ActorClientProxy, KeyName: keyName})
		if err != nil {
			logger.Warn().Err(err).Msg("Refused a proxied write while it waited for the start of a Transfer or a Share")
			http.Error(w, "qui cannot check whether a Transfer or a Share holds this torrent", http.StatusServiceUnavailable)
			return write, false
		}
		if !h.syncManager.HasGateWork(instanceID) {
			write.release = release
			return write, true
		}
		release()
		logger.Warn().Msg("Refused a proxied write that qui cannot read")
		http.Error(w, "qui cannot read the torrents of this request", http.StatusBadRequest)
		return write, false
	}
	if !changes {
		return write, true
	}

	release, err := h.syncManager.Admit(ctx, instanceID, change, qbittorrent.Actor{Kind: qbittorrent.ActorClientProxy, KeyName: keyName})
	if err == nil {
		write.change, write.release = &change, release
		return write, true
	}
	if checkErr, ok := errors.AsType[*qbittorrent.HoldCheckError](err); ok {
		logger.Warn().Str("error", redact.String(checkErr.Err.Error())).Msg("Refused a proxied write because qui cannot check its torrents for a Transfer or a Share")
		http.Error(w, "qui cannot check whether a Transfer or a Share holds this torrent", http.StatusServiceUnavailable)
		return write, false
	}
	logger.Warn().Err(err).Msg("Refused a proxied write to a torrent that a Transfer or a Share holds")
	http.Error(w, err.Error(), http.StatusConflict)
	return write, false
}

func hashesIn(form qbtForm, field string) []string {
	return []string{form.get(field)}
}

func hashChange(kind qbittorrent.ChangeKind) changeParse {
	return func(form qbtForm) (qbittorrent.Change, bool, error) {
		return qbittorrent.Change{Kind: kind}.On(hashesIn(form, "hash")), true, nil
	}
}

func deleteChange(form qbtForm) (qbittorrent.Change, bool, error) {
	kind := qbittorrent.ChangeDelete
	if strings.EqualFold(form.get("deleteFiles"), "true") {
		kind = qbittorrent.ChangeDeleteWithFiles
	}
	return qbittorrent.Change{Kind: kind}.On(hashesIn(form, "hashes")), true, nil
}

func setLocationChange(form qbtForm) (qbittorrent.Change, bool, error) {
	return qbittorrent.Change{Kind: qbittorrent.ChangeSetLocation, Path: strings.TrimSpace(form.get("location"))}.On(hashesIn(form, "hashes")), true, nil
}

func pathChange(kind qbittorrent.ChangeKind) changeParse {
	return func(form qbtForm) (qbittorrent.Change, bool, error) {
		return qbittorrent.Change{Kind: kind, Path: form.get("path")}.On(hashesIn(form, "id")), true, nil
	}
}

func setCategoryChange(form qbtForm) (qbittorrent.Change, bool, error) {
	return qbittorrent.Change{Kind: qbittorrent.ChangeSetCategory, Category: form.get("category")}.On(hashesIn(form, "hashes")), true, nil
}

func autoManagementChange(form qbtForm) (qbittorrent.Change, bool, error) {
	kind := qbittorrent.ChangeAutoTMMOff
	if strings.EqualFold(form.get("enable"), "true") {
		kind = qbittorrent.ChangeAutoTMMOn
	}
	return qbittorrent.Change{Kind: kind}.On(hashesIn(form, "hashes")), true, nil
}

func removeCategoriesChange(form qbtForm) (qbittorrent.Change, bool, error) {
	var names []string
	for _, list := range form["categories"] {
		names = slices.AppendSeq(names, strings.SplitSeq(list, "\n"))
	}
	names = slices.DeleteFunc(names, func(name string) bool { return name == "" })
	if len(names) == 0 {
		return qbittorrent.Change{}, false, nil
	}
	return qbittorrent.Change{Kind: qbittorrent.ChangeRemoveCategories, Categories: names}, true, nil
}

func editCategoryChange(form qbtForm) (qbittorrent.Change, bool, error) {
	hasSavePath := url.Values(form).Has("savePath")
	hasDownloadPath := url.Values(form).Has("downloadPathEnabled")
	if !hasSavePath && !hasDownloadPath {
		return qbittorrent.Change{}, false, nil
	}
	return qbittorrent.Change{
		Kind:             qbittorrent.ChangeEditCategory,
		EditedCategory:   form.get("category"),
		Path:             form.get("savePath"),
		KeepSavePath:     !hasSavePath,
		EditDownloadPath: hasDownloadPath,
	}, true, nil
}

func preferencesChange(form qbtForm) (qbittorrent.Change, bool, error) {
	var sent struct {
		SavePath jsontext.Value `json:"save_path"`
		TempPath jsontext.Value `json:"temp_path"`
	}
	if err := json.Unmarshal([]byte(form.get("json")), &sent); err != nil {
		return qbittorrent.Change{}, false, err
	}
	var paths qbittorrent.DefaultPaths
	var err error
	if paths.SavePath, err = sentPath(sent.SavePath); err != nil {
		return qbittorrent.Change{}, false, err
	}
	if paths.TempPath, err = sentPath(sent.TempPath); err != nil {
		return qbittorrent.Change{}, false, err
	}
	if paths.SavePath == nil && paths.TempPath == nil {
		return qbittorrent.Change{}, false, nil
	}
	return qbittorrent.Change{Kind: qbittorrent.ChangeSetPreferences, DefaultPaths: paths}, true, nil
}

func sentPath(value jsontext.Value) (*string, error) {
	if value == nil {
		return nil, nil
	}
	var path string
	return &path, json.Unmarshal(value, &path)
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
