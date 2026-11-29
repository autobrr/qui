// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"encoding/json"
	"errors"
	"maps"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/secrets"
)

func TestRSSItemsShapeGivesTheBytesOfToday(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		items  qbt.RSSItems
		hidden string
	}{
		{
			"HTML characters, text outside ASCII, two names with one Stand-in, and an unknown member",
			qbt.RSSItems{
				"Földer <b>": json.RawMessage(`{"Feed & Co":{"uid":"{1}","url":"https://tracker.example/rss/made-up-key","title":"Ünïcode <i>title</i> & more","articles":[` +
					`{"id":"https://tracker.example/dl/1?guid=made-up","title":"Show – S01 <tag> ü","description":"<a href=\"https://tracker.example/dl?passkey=made-up\">x</a>",` +
					`"torrentURL":"https://tracker.example/dl/1?passkey=made-up","link":"https://tracker.example/t/1","isRead":false,"extra":{"url":"https://tracker.example/x?k=made-up","n":[1,"a & b"]}}]}}`),
				"https://rss.example.invalid/feed/61522.xml":  json.RawMessage(`{"uid":"{2}","url":"https://rss.example.invalid/feed/61522.xml"}`),
				"https://rss.example.invalid/feed/135103.xml": json.RawMessage(`{"uid":"{3}","url":"https://rss.example.invalid/feed/135103.xml"}`),
				"Plain é": json.RawMessage(`{"uid":"{4}","url":"tracker.example/rss/made-up-key","title":"Plain \"quoted\" \\ back"}`),
			},
			`{"#d4e5a1ea":{"Feed \u0026 Co":{"uid":"{1}","url":"https://tracker.example#971a0b65","title":"","articles":[` +
				`{"id":"https://tracker.example#5542268e","title":"","description":"","torrentURL":"https://tracker.example","link":"https://tracker.example","isRead":false,` +
				`"extra":{"url":"https://tracker.example#aee91088","n":[1,"a \u0026 b"]}}]}},` +
				`"Plain é":{"uid":"{4}","url":"#4538a94a","title":"Plain \"quoted\" \\ back"},` +
				`"https://rss.example.invalid#757efa96":{"uid":"{3}","url":"https://rss.example.invalid#757efa96"},` +
				`"https://rss.example.invalid#757efa96":{"uid":"{2}","url":"https://rss.example.invalid#757efa96"}}`,
		},
		{
			"names after other values",
			qbt.RSSItems{"url": json.RawMessage(`{"Feed":{"url":"https://tracker.example/rss/made-up-key","title":"Feed"}}`), "link": json.RawMessage(`null`), "id": json.RawMessage(`7`), "Other": json.RawMessage(`{}`)},
			`{"Other":{},"id":7,"link":null,"url":{"Feed":{"url":"https://tracker.example#971a0b65","title":"Feed"}}}`,
		},
		{
			"a feed URL shows as its Stand-in, an article URL as its origin",
			qbt.RSSItems{"Feed": json.RawMessage(`{"url":"https://tracker.example/rss/made-up-key","articles":[{"url":"https://tracker.example/t/1?key=made-up-key"}]}`)},
			`{"Feed":{"url":"https://tracker.example#971a0b65","articles":[{"url":"https://tracker.example"}]}}`,
		},
		{"nil item tree", nil, `null`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tc.hidden, encodeFor(t, secrets.Audience{}, tc.items))
			assert.Equal(t, encodingJSON(t, tc.items), encodeFor(t, secrets.Full(), tc.items))
		})
	}
}

func TestRSSItemsShapeFailsTheEncodeForInputItCannotRead(t *testing.T) {
	t.Parallel()
	items := qbt.RSSItems{"Feed": json.RawMessage(`{"title":"\ud800"}`)}

	out, err := shapeTestEncoder.Marshal(secrets.Audience{}, items)
	require.Error(t, err)
	assert.Nil(t, out)
	require.NotErrorIs(t, err, errors.ErrUnsupported)
	assert.Equal(t, encodingJSON(t, items), encodeFor(t, secrets.Full(), items))
}

func TestRSSRuleAndMatchingArticleShapesGiveTheHiddenFormOfToday(t *testing.T) {
	t.Parallel()
	matches := qbt.RSSMatchingArticles{
		"https://tracker.example/rss/made-up-key": {"Show <b> ü https://tracker.example/t?k=made-up", "plain & ü"},
		"Feed é": nil,
	}
	source := maps.Clone(matches)
	source["https://tracker.example/rss/made-up-key"] = []string{"Show <b> ü https://tracker.example/t?k=made-up", "plain & ü"}
	rules := qbt.RSSRules{
		"r <1>": {Enabled: true, MustContain: "Show & <x> ü", AffectedFeeds: []string{"https://tracker.example/rss/made-up-key", "Plain é"}},
		"nil":   {},
	}
	for _, tc := range []struct {
		name   string
		value  any
		hidden string
	}{
		{"nil matching articles become an empty map", qbt.RSSMatchingArticles(nil), `{}`},
		{"matching articles", matches, `{"Feed é":null,"https://tracker.example#971a0b65":["","plain \u0026 ü"]}`},
		{
			"rules",
			rules,
			`{"nil":{"enabled":false,"priority":0,"useRegex":false,"mustContain":"","mustNotContain":"","affectedFeeds":null,"ignoreDays":0,"smartFilter":false},` +
				`"r \u003c1\u003e":{"enabled":true,"priority":0,"useRegex":false,"mustContain":"Show \u0026 \u003cx\u003e ü","mustNotContain":"",` +
				`"affectedFeeds":["https://tracker.example#971a0b65","#8805e10b"],"ignoreDays":0,"smartFilter":false}}`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tc.hidden, encodeFor(t, secrets.Audience{}, tc.value))
			assert.Equal(t, encodingJSON(t, tc.value), encodeFor(t, secrets.Full(), tc.value))
		})
	}
	encodeFor(t, secrets.Audience{}, matches)
	encodeFor(t, secrets.Audience{}, rules)
	assert.Equal(t, source, matches)
	assert.Equal(t, []string{"https://tracker.example/rss/made-up-key", "Plain é"}, rules["r <1>"].AffectedFeeds)
}
