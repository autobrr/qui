// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"strings"
	"unicode"

	"github.com/autobrr/rls"
)

const (
	musicFormatMismatchReason = "music format mismatch"
	musicArtistMissingReason  = "local name has no artist and no music format"
)

type musicFormat struct {
	codec    string
	bitrate  string
	bitDepth int
}

var musicCodecs = map[string]bool{"FLAC": true, "MP3": true, "AAC": true, "ALAC": true, "OPUS": true}

var mp3Bitrates = map[string]bool{"320": true, "256": true, "192": true, "V0": true, "V1": true, "V2": true, "APS": true, "APX": true}

type nameToken struct {
	text      string
	bracketed bool
}

func nameTokens(name string) []nameToken {
	var tokens []nameToken
	var current strings.Builder
	depth := 0
	flush := func() {
		if current.Len() > 0 {
			tokens = append(tokens, nameToken{text: current.String(), bracketed: depth > 0})
			current.Reset()
		}
	}
	for _, r := range strings.ToUpper(name) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			current.WriteRune(r)
			continue
		}
		flush()
		switch r {
		case '(', '[':
			depth++
		case ')', ']':
			depth = max(depth-1, 0)
		}
	}
	flush()
	return tokens
}

func readMusicFormat(name string) musicFormat {
	tokens := nameTokens(name)
	var format musicFormat
	for i, token := range tokens {
		nextIsBit := i+1 < len(tokens) && tokens[i+1].text == "BIT"
		afterMP3 := i > 0 && tokens[i-1].text == "MP3"
		switch text := token.text; {
		case musicCodecs[text]:
			format.codec = text
		case (token.bracketed || afterMP3) && mp3Bitrates[text]:
			format.bitrate = text
		case text == "24BIT", text == "24" && nextIsBit:
			format.bitDepth = 24
		case text == "16BIT", text == "16" && nextIsBit:
			format.bitDepth = 16
		}
	}
	if format.codec == "" && format.bitrate != "" {
		format.codec = "MP3"
	}
	return format
}

func (local musicFormat) conflictsWith(announced musicFormat) bool {
	switch {
	case local.codec == "" || announced.codec == "":
		return false
	case local.codec != announced.codec:
		return true
	case local.codec == "MP3":
		return local.bitrate != "" && announced.bitrate != "" && local.bitrate != announced.bitrate
	case local.codec == "FLAC":
		return local.bitDepth != 0 && local.bitDepth != cmp.Or(announced.bitDepth, 16)
	default:
		return false
	}
}

func unknownSizeMusicRejectReason(local, announced namedRelease) string {
	if announced.release == nil || announced.release.Type != rls.Music {
		return ""
	}
	localFormat := readMusicFormat(local.rawName)
	if localFormat.conflictsWith(readMusicFormat(announced.rawName)) {
		return musicFormatMismatchReason
	}
	if local.release != nil && local.release.Artist == "" && localFormat.codec == "" {
		return musicArtistMissingReason
	}
	return ""
}
