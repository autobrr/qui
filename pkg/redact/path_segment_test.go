// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package redact

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestRedactRemovesAKeyInADottedPathSegment(t *testing.T) {
	raw := "https://tracker.example.invalid/torrent/download/12345.abcdef0123456789abcdef0123456789"
	assert.NotContains(t, URLString(raw), "abcdef0123456789abcdef0123456789")
	assert.NotContains(t, String(`Get "`+raw+`": EOF`), "abcdef0123456789abcdef0123456789")
}

func TestURLStringKeepsTheIDBeforeADottedKey(t *testing.T) {
	got := URLString("https://tracker.example.invalid/torrent/download/12345.abcdef0123456789abcdef0123456789")
	assert.Equal(t, "https://tracker.example.invalid/torrent/download/12345.REDACTED", got)
}

func TestURLStringKeepsDottedNamesInThePath(t *testing.T) {
	for _, raw := range []string{
		"http://127.0.0.1:9117/files/Fake.Title.2020.1080p.WEB-DL.DDP5.1.H.264-FAKEGRP/Fake.Title.2020.1080p.WEB-DL.DDP5.1.H.264-FAKEGRP.torrent",
		"http://127.0.0.1:9117/files/Fake_Title_2020_1080p_WEB-DL_x264-FAKEGRP.mkv",
	} {
		assert.Equal(t, raw, URLString(raw))
	}
}
