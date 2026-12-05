// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"bytes"
	jsonv1 "encoding/json"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"io"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/secrets"
)

func hiddenRSSItems(items qbt.RSSItems) ([]byte, error) {
	full, err := json.Marshal(items, jsonv1.DefaultOptionsV1())
	if err != nil {
		return nil, err
	}
	return hideRSSLinks(full)
}

func hiddenRSSRule(rule qbt.RSSAutoDownloadRule) qbt.RSSAutoDownloadRule {
	if rule.AffectedFeeds == nil {
		return rule
	}
	feeds := make([]string, len(rule.AffectedFeeds))
	for i, feed := range rule.AffectedFeeds {
		feeds[i] = secrets.StandIn(feed)
	}
	rule.AffectedFeeds = feeds
	return rule
}

func hiddenRSSMatchingArticles(matches qbt.RSSMatchingArticles) qbt.RSSMatchingArticles {
	hidden := make(qbt.RSSMatchingArticles, len(matches))
	for feed, titles := range matches {
		if titles != nil {
			shown := make([]string, len(titles))
			for i, title := range titles {
				shown[i] = title
				if secrets.HoldsLink(title) {
					shown[i] = secrets.Origin(title)
				}
			}
			titles = shown
		}
		if secrets.HoldsLink(feed) {
			feed = secrets.StandIn(feed)
		}
		hidden[feed] = titles
	}
	return hidden
}

func unquoteRSSText(value jsontext.Value) ([]byte, error) {
	text := []byte(value[1 : len(value)-1])
	if bytes.IndexByte(text, '\\') < 0 {
		return text, nil
	}
	return jsontext.AppendUnquote(nil, value)
}

type rssValueKind int

const (
	rssText rssValueKind = iota
	rssLink
	rssID
	rssFeedURL
)

func rssKindOf(name []byte, inList bool) rssValueKind {
	switch string(name) {
	case "url":
		if inList {
			return rssLink
		}
		return rssFeedURL
	case "torrentURL", "link":
		return rssLink
	case "id":
		return rssID
	}
	return rssText
}

func writeRSSText(enc *jsontext.Encoder, value jsontext.Value, name bool, field rssValueKind) ([]byte, error) {
	text, err := unquoteRSSText(value)
	if err != nil {
		return nil, err
	}
	s := string(text)
	switch {
	case field == rssFeedURL:
		err = enc.WriteToken(jsontext.String(secrets.StandIn(s)))
	case field == rssLink:
		err = enc.WriteToken(jsontext.String(secrets.Origin(s)))
	case !secrets.HoldsLink(s):
		err = enc.WriteValue(value)
	case name || field == rssID:
		err = enc.WriteToken(jsontext.String(secrets.StandIn(s)))
	default:
		err = enc.WriteToken(jsontext.String(secrets.Origin(s)))
	}
	return text, err
}

func hideRSSLinks(items []byte) ([]byte, error) {
	lenient := []jsontext.Options{jsontext.AllowDuplicateNames(true), jsontext.AllowInvalidUTF8(true)}
	dec := jsontext.NewDecoder(bytes.NewReader(items), lenient...)
	var out bytes.Buffer
	out.Grow(len(items))
	enc := jsontext.NewEncoder(&out, lenient...)
	field := rssText
	for {
		if dec.PeekKind() == '"' {
			kind, length := dec.StackIndex(dec.StackDepth())
			name := kind == '{' && length%2 == 0
			value, err := dec.ReadValue()
			if err != nil {
				return nil, err
			}
			text, err := writeRSSText(enc, value, name, field)
			if err != nil {
				return nil, err
			}
			field = rssText
			if name {
				parent, _ := dec.StackIndex(dec.StackDepth() - 1)
				field = rssKindOf(text, parent == '[')
			}
			continue
		}
		tok, err := dec.ReadToken()
		if errors.Is(err, io.EOF) {
			return out.Bytes(), nil
		}
		if err != nil {
			return nil, err
		}
		field = rssText
		if err := enc.WriteToken(tok); err != nil {
			return nil, err
		}
	}
}
