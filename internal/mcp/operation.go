// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/autobrr/qui/internal/models"
)

type Operation struct {
	method     string
	route      string
	permission models.Permission
}

var (
	instancesRead = models.Permission{Area: models.AreaInstances, Level: models.LevelRead}
	torrentsRead  = models.Permission{Area: models.AreaTorrents, Level: models.LevelRead}

	opListInstances     = Operation{http.MethodGet, "/instances", instancesRead}
	opTorrentProperties = Operation{http.MethodGet, "/instances/{instanceID}/torrents/{hash}/properties", torrentsRead}
	opTorrentTrackers   = Operation{http.MethodGet, "/instances/{instanceID}/torrents/{hash}/trackers", torrentsRead}
	opTorrentFiles      = Operation{http.MethodGet, "/instances/{instanceID}/torrents/{hash}/files", torrentsRead}
)

type pathValues map[string]string

func (op Operation) path(values pathValues) (string, error) {
	var path strings.Builder
	rest := op.route
	for {
		before, param, found := strings.Cut(rest, "{")
		path.WriteString(before)
		if !found {
			return path.String(), nil
		}
		name, after, _ := strings.Cut(param, "}")
		value, ok := values[name]
		if !ok || value == "" {
			return "", fmt.Errorf("%s %s needs %s", op.method, op.route, name)
		}
		path.WriteString(url.PathEscape(value))
		rest = after
	}
}
