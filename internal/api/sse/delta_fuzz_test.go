// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package sse

import (
	"slices"
	"strconv"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
)

type streamClient struct {
	version StreamVersion
	order   []string
	names   map[string]string
	counts  *qbittorrent.TorrentCounts
	total   int
}

type streamClientView struct {
	Rows   []string
	Counts *qbittorrent.TorrentCounts
	Total  int
}

func (c *streamClient) apply(t *testing.T, p *StreamPayload) {
	t.Helper()
	require.NotNil(t, p)
	switch p.Type {
	case streamEventInit, streamEventUpdate:
		c.order = nil
		c.names = map[string]string{}
		for _, row := range p.Data.Torrents {
			c.order = append(c.order, row.Hash)
			c.names[row.Hash] = row.Name
		}
		c.counts = p.Data.Counts
	case streamEventDelta:
		require.Equal(t, c.version, p.Delta.BaseVersion, "the client missed a frame")
		for _, row := range p.Data.Torrents {
			c.names[row.Hash] = row.Name
		}
		if p.Delta.Order != nil {
			c.order = slices.Clone(*p.Delta.Order)
		}
		if p.Data.Counts != nil {
			c.counts = p.Data.Counts
		}
	default:
		t.Fatalf("unexpected frame type %q", p.Type)
	}
	c.total = p.Data.Total
	c.version = *p.Version
}

func (c *streamClient) view() streamClientView {
	rows := make([]string, 0, len(c.order))
	for _, hash := range c.order {
		rows = append(rows, hash+"="+c.names[hash])
	}
	return streamClientView{Rows: rows, Counts: c.counts, Total: c.total}
}

func pagesFromBytes(data []byte) []*qbittorrent.TorrentResponse {
	hashes := make([]string, 5)
	for i := range hashes {
		hashes[i] = strings.Repeat(string(rune('a'+i)), 40)
	}
	var pages []*qbittorrent.TorrentResponse
	for len(data) > 0 && len(pages) < 16 {
		header := data[0]
		data = data[1:]
		resp := &qbittorrent.TorrentResponse{}
		if header&0x10 != 0 {
			total := int(header >> 5)
			resp.Counts = &qbittorrent.TorrentCounts{Status: map[string]int{"all": total}, Total: total}
		}
		seen := map[string]bool{}
		for range int(header % 4) {
			if len(data) == 0 {
				break
			}
			b := data[0]
			data = data[1:]
			hash := hashes[int(b)%len(hashes)]
			if seen[hash] {
				continue
			}
			seen[hash] = true
			resp.Torrents = append(resp.Torrents, qbittorrent.TorrentView{Torrent: &qbt.Torrent{Hash: hash, Name: "N" + strconv.Itoa(int(b>>3)%3)}})
		}
		resp.Total = len(resp.Torrents)
		pages = append(pages, resp)
	}
	return pages
}

func staleCandidate(page *qbittorrent.TorrentResponse) *qbittorrent.TorrentResponse {
	stale := &qbittorrent.TorrentResponse{Total: len(page.Torrents) + 1}
	for _, row := range slices.Backward(page.Torrents) {
		stale.Torrents = append(stale.Torrents, qbittorrent.TorrentView{Torrent: &qbt.Torrent{Hash: row.Hash, Name: "stale"}})
	}
	return stale
}

func FuzzStreamJoinerConvergesWithFirstClient(f *testing.F) {
	f.Add([]byte{0x13, 0x00, 0x09, 0x02, 0x02, 0x01, 0x11, 0x01, 0x22}, uint8(2), false)
	f.Add([]byte{0x31, 0x00, 0x02, 0x11, 0x01, 0x10}, uint8(2), true)
	f.Add([]byte{0x01, 0x00, 0x02, 0x00, 0x01, 0x03}, uint8(1), false)
	f.Add([]byte{0x33, 0x00, 0x01, 0x02, 0x00, 0x53, 0x0a, 0x01, 0x00}, uint8(3), true)
	f.Add([]byte{0x00}, uint8(0), false)
	f.Fuzz(func(t *testing.T, data []byte, joinAt uint8, seedByUpdate bool) {
		pages := pagesFromBytes(data)
		if len(pages) == 0 {
			return
		}
		g := &subscriptionGroup{version: StreamVersion{Major: 1}}
		opts := StreamOptions{View: qbittorrent.TorrentListView{InstanceID: 1}}
		meta := &StreamMeta{}

		var first streamClient
		if seedByUpdate {
			first.apply(t, g.buildUpdatePayload(opts, pages[0], meta))
		} else {
			first.apply(t, g.buildInitPayload(opts, pages[0], meta))
		}

		join := 1 + int(joinAt)%len(pages)
		var joiner streamClient
		joined := false
		for i := 1; i <= len(pages); i++ {
			if i == join {
				joiner.apply(t, g.buildInitPayload(opts, staleCandidate(pages[i-1]), meta))
				joined = true
			}
			if i == len(pages) {
				break
			}
			payload := g.buildUpdatePayload(opts, pages[i], meta)
			first.apply(t, payload)
			if joined {
				joiner.apply(t, payload)
			}
		}

		last := pages[len(pages)-1]
		want := streamClientView{Total: last.Total, Rows: []string{}}
		for _, row := range last.Torrents {
			want.Rows = append(want.Rows, row.Hash+"="+row.Name)
		}
		for _, page := range pages {
			if page.Counts != nil {
				want.Counts = page.Counts
			}
		}
		require.Equal(t, want, first.view(), "the first client")
		require.Equal(t, want, joiner.view(), "a client that joined before page %d", join)
		require.Equal(t, first.version, joiner.version)
	})
}
