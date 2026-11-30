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

var sampleRates = map[string]bool{"44": true, "48": true, "88": true, "96": true, "176": true, "192": true}

var musicSources = map[string]bool{"WEB": true, "CD": true, "VINYL": true}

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
	pastTitle := false
	for i, token := range tokens {
		afterMP3 := i > 0 && tokens[i-1].text == "MP3"
		depth := bitDepthAt(tokens, i)
		switch text := token.text; {
		case musicCodecs[text] && (token.bracketed || pastTitle || bitDepthAt(tokens, i+1) != 0):
			format.codec = text
		case (token.bracketed || afterMP3) && mp3Bitrates[text]:
			format.bitrate = text
		case depth != 0:
			format.bitDepth = depth
		}
		pastTitle = pastTitle || token.bracketed || musicSources[token.text]
	}
	if format.codec == "" && format.bitrate != "" {
		format.codec = "MP3"
	}
	return format
}

func bitDepthAt(tokens []nameToken, i int) int {
	if i >= len(tokens) {
		return 0
	}
	next := ""
	if i+1 < len(tokens) {
		next = tokens[i+1].text
	}
	statesDepth := next == "BIT" || sampleRates[next]
	switch text := tokens[i].text; {
	case text == "24BIT", text == "24" && statesDepth:
		return 24
	case text == "16BIT", text == "16" && statesDepth:
		return 16
	default:
		return 0
	}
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
	if local.release != nil && local.release.Artist == "" && !strings.Contains(local.rawName, "-") && localFormat.codec == "" {
		return musicArtistMissingReason
	}
	return ""
}
