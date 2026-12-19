// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbtstub

import (
	"net/http"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
)

func (s *Server) trackerTorrents(hashes string, star bool) []*Torrent {
	if star && hashes == "*" {
		hashes = "all"
	}
	return s.selected(hashes, "|")
}

func trackerURLs(list string) []string {
	urls := strings.FieldsFunc(list, func(r rune) bool { return r == '\n' || r == '|' })
	for i := range urls {
		urls[i] = strings.TrimSpace(urls[i])
	}
	return slices.DeleteFunc(urls, func(url string) bool { return url == "" })
}

func hasTracker(t *Torrent, url string) bool {
	return slices.ContainsFunc(t.Trackers, func(tracker qbt.TorrentTracker) bool { return tracker.Url == url })
}

func (s *Server) addTrackers(w http.ResponseWriter, param func(string) string) {
	torrents := s.trackerTorrents(param("hash"), false)
	if len(torrents) == 0 {
		http.NotFound(w, nil)
		return
	}
	for _, t := range torrents {
		for _, url := range trackerURLs(param("urls")) {
			if !hasTracker(t, url) {
				t.Trackers = append(slices.Clip(t.Trackers), qbt.TorrentTracker{Url: url, Status: qbt.TrackerStatusNotContacted})
			}
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) editTracker(w http.ResponseWriter, param func(string) string) {
	t, ok := s.torrent(param("hash"))
	if !ok {
		http.NotFound(w, nil)
		return
	}
	old, replacement := param("origUrl"), param("newUrl")
	if s.webAPIAtLeast("2.13.0") {
		old = param("url")
	}
	i := slices.IndexFunc(t.Trackers, func(tracker qbt.TorrentTracker) bool { return tracker.Url == old })
	if i < 0 || hasTracker(t, replacement) {
		w.WriteHeader(http.StatusConflict)
		return
	}
	t.Trackers = slices.Clone(t.Trackers)
	t.Trackers[i] = qbt.TorrentTracker{Url: replacement, Status: qbt.TrackerStatusNotContacted}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) removeTrackers(w http.ResponseWriter, param func(string) string) {
	torrents := s.trackerTorrents(param("hash"), true)
	if len(torrents) == 0 {
		http.NotFound(w, nil)
		return
	}
	urls := trackerURLs(param("urls"))
	removed := false
	for _, t := range torrents {
		kept := slices.DeleteFunc(slices.Clone(t.Trackers), func(tracker qbt.TorrentTracker) bool {
			return slices.Contains(urls, tracker.Url)
		})
		removed = removed || len(kept) < len(t.Trackers)
		t.Trackers = kept
	}
	if !removed {
		w.WriteHeader(http.StatusConflict)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
