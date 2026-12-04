// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/jackett"
)

type searchStreamLine struct {
	Type     string          `json:"type"`
	Results  []searchLinkRow `json:"results"`
	Response *struct {
		Results []searchLinkRow `json:"results"`
	} `json:"response"`
}

type searchLinkRow struct {
	IndexerID   int    `json:"indexer_id"`
	DownloadURL string `json:"download_url"`
	InfoURL     string `json:"info_url"`
	GUID        string `json:"guid"`
}

func TestSearchStreamHidesLinksFromAReadKey(t *testing.T) {
	rig := newSecretsRig(t)
	readKey := rig.key(t, readPermissions()...)
	withWrite := rig.key(t, models.Permission{Area: models.AreaIndexers, Level: models.LevelRead}, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})
	details, err := url.Parse(rig.feedDetails)
	require.NoError(t, err)
	body := `{"query":"Show","cache_mode":"bypass"}`

	for _, caller := range []struct {
		name string
		key  string
		full bool
	}{
		{"key with only read permissions", readKey, false},
		{"key with Torrents write", withWrite, true},
	} {
		status, response := rig.post(t, "/api/torznab/search/stream", caller.key, nil, body)
		require.Equal(t, http.StatusOK, status, "%s: %s", caller.name, response)

		lines := parseSearchStream(t, response)
		require.Len(t, lines, 2, response)
		require.Equal(t, "results", lines[0].Type, response)
		require.Equal(t, "done", lines[1].Type, response)
		require.NotNil(t, lines[1].Response, response)

		for _, rows := range [][]searchLinkRow{lines[0].Results, lines[1].Response.Results} {
			require.Len(t, rows, 1, response)
			got := rows[0]
			if caller.full {
				require.Equal(t, rig.feedLink, got.DownloadURL, caller.name)
				require.Equal(t, rig.feedDetails, got.InfoURL, caller.name)
				require.Equal(t, rig.feedGUID, got.GUID, caller.name)
				continue
			}
			require.Empty(t, got.DownloadURL, caller.name)
			require.Equal(t, details.Scheme+"://"+details.Host, got.InfoURL, caller.name)
			require.Equal(t, jackett.HiddenGUID(got.IndexerID, rig.feedGUID, rig.feedLink), got.GUID, caller.name)
		}
		if !caller.full {
			for _, secret := range rig.planted {
				assert.NotContains(t, response, secret.value, "the stream gives the %s to a read key", secret.name)
			}
		}
	}
}

func TestSearchStreamAnswersNotFoundWhileItsExperimentalFeatureIsOff(t *testing.T) {
	rig := newSecretsRig(t, func(deps *Dependencies) {
		deps.Experimental = experimental.New(nil)
	})
	key := rig.key(t, readPermissions()...)
	body := `{"query":"Show","cache_mode":"bypass"}`

	status, response := rig.post(t, "/api/torznab/search/stream", key, nil, body)
	require.Equal(t, http.StatusNotFound, status, response)

	status, response = rig.post(t, "/api/torznab/search", key, nil, body)
	require.Equal(t, http.StatusOK, status, response)
	require.Contains(t, response, `"total":1`)
}

func parseSearchStream(t *testing.T, body string) []searchStreamLine {
	t.Helper()
	var lines []searchStreamLine
	for raw := range strings.Lines(body) {
		var line searchStreamLine
		require.NoError(t, json.Unmarshal([]byte(raw), &line), raw)
		lines = append(lines, line)
	}
	return lines
}
