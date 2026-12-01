// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"
)

func FuzzRARVolumeIsAnArchiveAndNeverNamesASeason(f *testing.F) {
	f.Add("Puzzle.Quest.Deluxe-NOGRP", uint8(1), uint8(1), false)
	f.Add("Puzzle.Quest.Deluxe-NOGRP", uint8(8), uint8(2), true)
	f.Add("Night.Shift.S02E03.1080p.WEB-NOGRP", uint8(0), uint8(5), false)
	f.Add("Stone.Gate.2021.720p.BluRay-NOGRP", uint8(2), uint8(99), true)
	f.Add("game", uint8(5), uint8(0), false)
	f.Add("", uint8(0), uint8(0), false)
	f.Add("Night.Shift.S02-NOGRP", uint8(1), uint8(3), false)
	f.Add("00000000000.S01", uint8(1), uint8(2), false)
	f.Fuzz(func(t *testing.T, base string, letter, volume uint8, upper bool) {
		if !utf8.ValidString(base) {
			t.Skip()
		}
		suffix := fmt.Sprintf(".%c%02d", 'r'+rune(letter%9), volume%100)
		if upper {
			suffix = strings.ToUpper(suffix)
		}
		for _, name := range []string{base + suffix, base + ".rar", base + ".RAR"} {
			if !isArchiveFilename(strings.ToLower(name)) {
				t.Fatalf("isArchiveFilename(%q) = false", strings.ToLower(name))
			}
		}
		m := matcher{}
		bare, volumeRelease := m.parseReleaseName(base), m.parseFileRelease(base+suffix)
		if volumeRelease.Series != bare.Series || volumeRelease.Episode != bare.Episode {
			t.Fatalf("parseFileRelease(%q) reads S%dE%d, and %q reads S%dE%d", base+suffix, volumeRelease.Series, volumeRelease.Episode, base, bare.Series, bare.Episode)
		}
	})
}
