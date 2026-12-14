// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	qbt "github.com/autobrr/go-qbittorrent"
)

func FuzzSearchFindsATorrentByAnyPlainPartOfItsName(f *testing.F) {
	f.Add("Some.Show.S01.1080p.WEB-DL-[GRP]", uint16(27), uint16(32))
	f.Add("[Group] Album (2020) [FLAC]", uint16(0), uint16(13))
	f.Add("[Group] Album (2020) [FLAC]", uint16(21), uint16(27))
	f.Add("Show.S01", uint16(0), uint16(8))
	f.Add("Ärger.im.Garten", uint16(0), uint16(6))
	f.Add("Film (2020) {imdb-tt0000001}", uint16(12), uint16(28))
	f.Fuzz(func(t *testing.T, name string, from, to uint16) {
		i, j := int(from)%(len(name)+1), int(to)%(len(name)+1)
		if i > j {
			i, j = j, i
		}
		part := name[i:j]
		if !utf8.ValidString(name) || !utf8.ValidString(part) || strings.ContainsAny(part, "*?") {
			t.Skip()
		}
		for word := range strings.FieldsSeq(part) {
			if strings.ContainsRune("-!+", rune(word[0])) {
				t.Skip()
			}
		}
		torrent := &qbt.Torrent{Name: name, Hash: "abcdef0123456789abcdef0123456789abcdef01"}
		if got := searchTorrents([]*qbt.Torrent{torrent}, part, false); !slices.Contains(got, torrent) {
			t.Fatalf("a search for %q does not find the torrent %q", part, name)
		}
	})
}
