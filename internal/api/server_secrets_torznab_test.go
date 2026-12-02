// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/base64"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

const (
	stubCaps = `<?xml version="1.0" encoding="UTF-8"?><caps><server title="stub"/><limits default="100" max="100"/>` +
		`<searching><search available="yes" supportedParams="q"/><tv-search available="yes" supportedParams="q,season,ep"/>` +
		`<movie-search available="yes" supportedParams="q"/></searching>` +
		`<categories><category id="5000" name="TV"/><category id="2000" name="Movies"/></categories></caps>`
	stubReleaseName   = "Show.S01.1080p.WEB-DL-GRP"
	stubNoResultQuery = "Nothing"
)

func (rig *secretsRig) torznabFeed(link string) string {
	return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel>` +
		`<title>stub</title><item><title>` + stubReleaseName + `</title><guid>` + rig.feedGUID + `</guid>` +
		`<link>` + link + `</link><comments>` + rig.feedDetails + `</comments>` +
		`<pubDate>Tue, 24 Nov 2026 08:00:00 +0000</pubDate><size>100</size><category>5000</category>` +
		`<enclosure url="` + link + `" length="100" type="application/x-bittorrent"/>` +
		`<torznab:attr name="seeders" value="5"/></item></channel></rss>`
}

func (rig *secretsRig) startTorznab(t *testing.T) *httptest.Server {
	t.Helper()
	torrent, err := base64.StdEncoding.DecodeString(walkTorrent)
	require.NoError(t, err)
	linkPath := "/dl/1?passkey=" + rig.plant("search result link passkey", shownWithTorrentsWrite)
	rig.feedGUID = "https://indexer.example.invalid/t/1?key=" + rig.plant("search result GUID passkey", shownWithTorrentsWrite)
	rig.feedDetails = "https://indexer.example.invalid/t/1?key=" + rig.plant("search result details passkey", shownWithTorrentsWrite)
	srv := startStub(t, func(r *http.Request) string {
		switch {
		case r.URL.Query().Get("t") == "caps":
			return stubCaps
		case strings.HasPrefix(r.URL.Path, "/dl/"):
			rig.downloads <- r.URL.Query().Get("passkey")
			return string(torrent)
		case r.URL.Query().Get("q") == stubNoResultQuery:
			return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>stub</title></channel></rss>`
		default:
			return rig.torznabFeed("http://" + r.Host + linkPath)
		}
	})
	rig.feedLink = srv.URL + linkPath
	return srv
}

func startStub(t *testing.T, answer func(*http.Request) string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, answer(r))
	}))
	t.Cleanup(srv.Close)
	return srv
}
