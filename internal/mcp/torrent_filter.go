// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/url"
	"slices"
)

type torrentStatus string

var torrentStatuses = []torrentStatus{
	"completed", "stopped", "running", "seeding", "downloading", "active", "inactive",
	"stalled", "stalled_seeding", "stalled_downloading", "checking", "moving", "errored",
	"unregistered", "tracker_down", "tracker_error",
}

var trackerHealthStatuses = []torrentStatus{"unregistered", "tracker_down", "tracker_error"}

func isTrackerHealthStatus(status torrentStatus) bool {
	return slices.Contains(trackerHealthStatuses, status)
}

var errNoTrackerHealth = errors.New("qBittorrent on this instance does not report tracker health, so qui cannot tell which torrents are unregistered, tracker_down or tracker_error; a newer qBittorrent on that instance reports it")

type torrentFilter struct {
	Text       string          `json:"text,omitempty" jsonschema:"the words of the search box of the torrent list: they match the name, the category or the tags, or a whole hash, and a word that starts with - hides the torrents that contain it"`
	Status     []torrentStatus `json:"status,omitempty" jsonschema:"torrents in any of these statuses"`
	Categories []string        `json:"categories,omitempty" jsonschema:"torrents in any of these categories; an empty string matches the torrents with no category"`
	Tags       []string        `json:"tags,omitempty" jsonschema:"torrents with any of these tags; an empty string matches the torrents with no tag"`
	HideTags   []string        `json:"hide_tags,omitempty" jsonschema:"leave out the torrents with any of these tags"`
	Trackers   []string        `json:"trackers,omitempty" jsonschema:"torrents on any of these tracker domains, as summarize_torrents names them"`
	Expression string          `json:"expression,omitempty" jsonschema:"an Expression filter over the fields of a qBittorrent torrent, with their Go names, for example Ratio > 2 && Category == \"tv\"; it compares Hash, InfohashV1 and InfohashV2 only to a whole hash that is a string constant of its own, with ==, != or in, and it cannot read Comment, MagnetURI or $env"`
}

type apiTorrentFilters struct {
	Status      []torrentStatus `json:"status,omitempty"`
	Categories  []string        `json:"categories,omitempty"`
	Tags        []string        `json:"tags,omitempty"`
	ExcludeTags []string        `json:"excludeTags,omitempty"`
	Trackers    []string        `json:"trackers,omitempty"`
	Expr        string          `json:"expr,omitempty"`
}

func (f torrentFilter) apiFilters() apiTorrentFilters {
	return apiTorrentFilters{
		Status: f.Status, Categories: f.Categories, Tags: f.Tags, ExcludeTags: f.HideTags, Trackers: f.Trackers, Expr: f.Expression,
	}
}

func (f torrentFilter) query() (url.Values, error) {
	filters, err := json.Marshal(f.apiFilters())
	if err != nil {
		return nil, err
	}
	query := url.Values{"filters": {string(filters)}}
	if f.Text != "" {
		query.Set("search", f.Text)
	}
	return query, nil
}

func (f torrentFilter) empty() bool {
	return f.Text == "" && f.Expression == "" && len(f.Status) == 0 && len(f.Categories) == 0 && len(f.Tags) == 0 && len(f.HideTags) == 0 && len(f.Trackers) == 0
}

func expressionError(message string) error {
	if message == "" {
		return nil
	}
	return fmt.Errorf("the Expression filter does not compile, so it matches nothing: %s", message)
}
