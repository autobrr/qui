// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"fmt"
	"net/http"
	"strings"
	"time"
)

const (
	torznabPort  = 9117
	torznabAlias = "torznab"
)

const torznabCaps = `<?xml version="1.0" encoding="UTF-8"?>
<caps>
  <server title="Capture Torznab"/>
  <limits default="100" max="100"/>
  <searching>
    <search available="yes" supportedParams="q"/>
    <tv-search available="yes" supportedParams="q,season,ep,tvdbid,imdbid"/>
    <movie-search available="yes" supportedParams="q,imdbid,tmdbid"/>
    <music-search available="no" supportedParams="q"/>
    <audio-search available="no" supportedParams="q"/>
    <book-search available="no" supportedParams="q"/>
  </searching>
  <categories>
    <category id="2000" name="Movies">
      <subcat id="2040" name="Movies/HD"/>
    </category>
    <category id="5000" name="TV">
      <subcat id="5040" name="TV/HD"/>
    </category>
  </categories>
</caps>
`

type torznabRelease struct {
	id, title, category, infohash, extra string
	size                                 int64
	seeders, peers                       int
	downloadFactor                       string
}

var torznabReleases = []torznabRelease{
	{id: "1", title: "Capture.Show.S01E01.1080p.WEB.H264-CAPTURE", category: "5040", size: 1234567890, seeders: 12, peers: 15,
		infohash: "0123456789abcdef0123456789abcdef01234567", downloadFactor: "0", extra: `<torznab:attr name="tvdbid" value="81189"/>`},
	{id: "2", title: "Capture.Movie.1999.1080p.BluRay.x264-CAPTURE", category: "2040", size: 9876543210, seeders: 3, peers: 4,
		infohash: "89abcdef0123456789abcdef0123456789abcdef", downloadFactor: "1",
		extra: `<torznab:attr name="imdb" value="0133093"/><torznab:attr name="tmdbid" value="603"/>`},
}

var torznabPubDate = time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC).Format(time.RFC1123Z)

func torznabHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/xml")
		if r.URL.Query().Get("t") == "caps" {
			fmt.Fprint(w, torznabCaps)
			return
		}
		fmt.Fprint(w, torznabFeed(baseURL(r)))
	})
	mux.HandleFunc("GET /download/{id}", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "the capture serves no torrent", http.StatusNotFound)
	})
	return mux
}

func baseURL(r *http.Request) string {
	return "http://" + r.Host
}

func torznabFeed(base string) string {
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:torznab="http://torznab.com/schemas/2015/feed">
  <channel>
    <title>Capture Torznab</title>
    <description>Fixed releases of the qui capture command</description>
`)
	for _, release := range torznabReleases {
		link := base + "/download/" + release.id + ".torrent"
		fmt.Fprintf(&b, `    <item>
      <title>%s</title>
      <guid>%s/details/%s</guid>
      <comments>%s/details/%s</comments>
      <pubDate>%s</pubDate>
      <size>%d</size>
      <link>%s</link>
      <category>%s</category>
      <enclosure url="%s" length="%d" type="application/x-bittorrent"/>
      <torznab:attr name="category" value="%s"/>
      <torznab:attr name="seeders" value="%d"/>
      <torznab:attr name="peers" value="%d"/>
      <torznab:attr name="infohash" value="%s"/>
      <torznab:attr name="downloadvolumefactor" value="%s"/>
      <torznab:attr name="uploadvolumefactor" value="1"/>
      %s
    </item>
`, release.title, base, release.id, base, release.id, torznabPubDate, release.size, link, release.category,
			link, release.size, release.category, release.seeders, release.peers, release.infohash, release.downloadFactor, release.extra)
	}
	b.WriteString("  </channel>\n</rss>\n")
	return b.String()
}

func serveTorznab() error {
	server := &http.Server{
		Addr:              fmt.Sprintf(":%d", torznabPort),
		Handler:           torznabHandler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	return server.ListenAndServe()
}
