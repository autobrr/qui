// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
)

type existingTorrent struct {
	Hash string `json:"hash"`
	Name string `json:"name"`
}

type failedURL struct {
	URL      string           `json:"url"`
	Error    string           `json:"error"`
	Existing *existingTorrent `json:"existing,omitzero"`
}

type failedFile struct {
	Filename string           `json:"filename"`
	Error    string           `json:"error"`
	Existing *existingTorrent `json:"existing,omitzero"`
}

type addTorrentAnswer struct {
	Error       string       `json:"error,omitempty"`
	Message     string       `json:"message,omitempty"`
	Added       int          `json:"added"`
	Failed      int          `json:"failed"`
	FailedURLs  []failedURL  `json:"failedURLs,omitempty"`
	FailedFiles []failedFile `json:"failedFiles,omitempty"`
}

type addTally struct {
	added       int
	failedURLs  []failedURL
	failedFiles []failedFile
	last        error
}

func (t *addTally) link(url string, err error) {
	if err == nil {
		t.added++
		return
	}
	t.last = err
	t.failedURLs = append(t.failedURLs, failedURL{URL: url, Error: err.Error(), Existing: existingOf(err)})
}

func (t *addTally) file(name string, err error) {
	if err == nil {
		t.added++
		return
	}
	t.last = err
	t.failedFiles = append(t.failedFiles, failedFile{Filename: name, Error: err.Error(), Existing: existingOf(err)})
}

func (t *addTally) unread(name, reason string) {
	t.failedFiles = append(t.failedFiles, failedFile{Filename: name, Error: reason})
}

func existingOf(err error) *existingTorrent {
	duplicate, ok := errors.AsType[*qbittorrent.DuplicateTorrentError](err)
	if !ok {
		return nil
	}
	return &existingTorrent{Hash: duplicate.Existing.Hash, Name: duplicate.Existing.Name}
}

func (t *addTally) respond(w http.ResponseWriter, r *http.Request, instanceID int) {
	answer := addTorrentAnswer{
		Added:       t.added,
		Failed:      len(t.failedURLs) + len(t.failedFiles),
		FailedURLs:  t.failedURLs,
		FailedFiles: t.failedFiles,
	}
	if answer.Failed > 0 {
		log.Error().Err(t.last).Int("instanceID", instanceID).Int("added", answer.Added).Int("failed", answer.Failed).
			Msg("Failed to add torrents")
	}
	switch {
	case answer.Failed > 0 && answer.Added == 0:
		answer.Error = fmt.Sprintf("Failed to add all torrents: %v", t.last)
		RespondJSON(w, r, http.StatusInternalServerError, answer)
		return
	case answer.Failed > 0:
		answer.Message = fmt.Sprintf("Added %d torrent(s), %d failed", answer.Added, answer.Failed)
	case answer.Added > 1:
		answer.Message = fmt.Sprintf("%d torrents added successfully", answer.Added)
	default:
		answer.Message = "Torrent added successfully"
	}
	log.Debug().Int("instanceID", instanceID).Msg("Torrent added - next request will get fresh data from sync manager")
	RespondJSON(w, r, http.StatusCreated, answer)
}
