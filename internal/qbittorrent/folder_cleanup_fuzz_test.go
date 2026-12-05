// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"strings"
	"testing"

	"github.com/autobrr/qui/internal/fsops"
)

func FuzzPathUnderFindsNoFolderBelowItself(f *testing.F) {
	f.Add(`\\nas\share`, "Movies", true)
	f.Add(`\\nas\share\torrents`, "Show.S01", true)
	f.Add(`C:\`, "data", true)
	f.Add(`C:\data\torrents`, "Film (2020)", true)
	f.Add("/data/torrents", "Album", false)
	f.Add("/", "data", false)
	f.Fuzz(func(t *testing.T, raw, name string, windows bool) {
		d := fsops.SlashPaths
		if windows {
			d = fsops.WindowsPaths
		}
		p, sep := d.Clean(raw), d.Separator()
		if pathUnder(d, p, p) {
			t.Fatalf("%q is below itself", p)
		}
		if !strings.HasSuffix(p, sep) {
			if pathUnder(d, p+sep, p) {
				t.Fatalf("%q is below %q", p+sep, p)
			}
			if !pathAtOrUnder(d, p+sep, p) {
				t.Fatalf("%q is not at or below %q", p+sep, p)
			}
		}
		if name == "" || name == "." || name == ".." || strings.ContainsAny(name, `/\`) {
			return
		}
		child := p + sep + name
		if strings.HasSuffix(p, sep) {
			child = p + name
		}
		if !pathUnder(d, child, p) || !pathAtOrUnder(d, child, p) {
			t.Fatalf("%q is not below %q", child, p)
		}
	})
}
