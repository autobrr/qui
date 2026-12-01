// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
)

func fuzzRewriteSeparators(p string, noise []byte) string {
	isSeparator := func(c byte) bool { return c == '/' || c == '\\' }
	lead := 0
	for lead < len(p) && isSeparator(p[lead]) {
		lead++
	}
	var b strings.Builder
	b.WriteString(p[:lead])
	kept := 0
	if lead == 2 {
		kept = 2
	}
	n := 0
	for i := lead; i < len(p); i++ {
		if !isSeparator(p[i]) || kept > 0 {
			if isSeparator(p[i]) {
				kept--
			}
			b.WriteByte(p[i])
			continue
		}
		var choice byte
		if len(noise) > 0 {
			choice = noise[n%len(noise)] >> (n / len(noise) % 4 * 2)
		}
		n++
		switch choice & 3 {
		case 0:
			b.WriteByte('/')
		case 1:
			b.WriteString("//")
		case 2:
			b.WriteString("/./")
		default:
			b.WriteByte('\\')
		}
	}
	bareDrive := len(p) == 2 && p[1] == ':'
	if len(noise) > 0 && noise[0]&0x80 != 0 && !bareDrive {
		b.WriteByte('/')
	}
	return b.String()
}

func FuzzSavePathMatchesHoweverItIsWritten(f *testing.F) {
	f.Add("/data/movies", []byte{0x01})
	f.Add("/Data/Movies/", []byte{0x02, 0x03})
	f.Add("/data/tv", []byte{0x80})
	f.Add(`D:\Media\TV`, []byte{0x01, 0x02})
	f.Add("/mnt/pool/../media/tv", []byte{0x1b, 0x06})
	f.Add("//server/share/media", []byte{0x05})
	f.Add("relative/path", []byte{0x09, 0x80})
	f.Fuzz(func(t *testing.T, savePath string, noise []byte) {
		if strings.Trim(savePath, `/\`) == "" {
			t.Skip()
		}
		written := fuzzRewriteSeparators(savePath, noise)
		if !inSavePath(qbt.Torrent{SavePath: savePath}, written) {
			t.Fatalf("a torrent in %q is not in the save path %q (keys %q and %q)", savePath, written, normalizePath(savePath), normalizePath(written))
		}
	})
}
