// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
)

func TestRSSRulePreviewRestoresFeedsAndHidesLinks(t *testing.T) {
	rig := newSecretsRig(t)
	rssRead := models.Permission{Area: models.AreaRSS, Level: models.LevelRead}
	rssWrite := models.Permission{Area: models.AreaRSS, Level: models.LevelWrite}
	readKey := rig.key(t, rssRead)
	editKey := rig.key(t, rssRead, rssWrite)
	writeKey := rig.key(t, rssRead, rssWrite, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})
	planted := map[string]string{}
	for _, secret := range rig.planted {
		planted[secret.name] = secret.value
	}
	feedURL := "https://rss.example.invalid/rss/" + planted["RSS feed key"] + "/feed.xml"
	const route = "/api/instances/1/rss/rule-preview"
	body := `{"rule":{"enabled":true,"mustContain":"Show","affectedFeeds":["https://rss.example.invalid#7ca629d1"]}}`

	status, answer := rig.sendBody(t, http.MethodPost, route, readKey, nil, body)
	assert.Equal(t, http.StatusForbidden, status, answer)

	savedBefore, _ := rig.stubRecord()
	writesBefore := len(rig.stubRSSWrites())
	status, hidden := rig.sendBody(t, http.MethodPost, route, editKey, nil, body)
	require.Equal(t, http.StatusOK, status, hidden)
	assert.Contains(t, hidden, `"https://rss.example.invalid#9266f3f2"`)
	assert.Contains(t, hidden, `"Feed":[""]`)
	for _, name := range []string{"RSS feed name key", "RSS article title key"} {
		assert.NotContains(t, hidden, planted[name], "the preview gives the %s to a key without Torrents write", name)
	}

	saved, _ := rig.stubRecord()
	require.Len(t, saved, len(savedBefore)+1)
	var savedRule qbt.RSSAutoDownloadRule
	require.NoError(t, json.Unmarshal([]byte(saved[len(savedBefore)]), &savedRule))
	assert.Equal(t, []string{feedURL}, savedRule.AffectedFeeds)
	assert.False(t, savedRule.Enabled)
	writes := rig.stubRSSWrites()[writesBefore:]
	require.Len(t, writes, 1)
	assert.Equal(t, "removeRule", writes[0].endpoint)
	assert.True(t, strings.HasPrefix(writes[0].form.Get("ruleName"), "qui-preview-safe-to-delete-"), writes[0].form.Get("ruleName"))

	status, full := rig.sendBody(t, http.MethodPost, route, writeKey, nil, body)
	require.Equal(t, http.StatusOK, status, full)
	assert.Contains(t, full, planted["RSS article title key"])
}
