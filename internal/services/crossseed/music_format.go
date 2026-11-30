// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"slices"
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

var sampleRates = map[string]bool{"44": true, "44.1": true, "48": true, "88": true, "88.2": true, "96": true, "176": true, "176.4": true, "192": true}

var formatMarkers = map[string]bool{
	"WEB": true, "CD": true, "VINYL": true, "LOSSLESS": true, "LOSSY": true,
	"VBR": true, "CBR": true, "BIT": true, "16BIT": true, "24BIT": true,
}

type nameToken struct {
	text  string
	group int
}

func nameTokens(name string) []nameToken {
	var tokens []nameToken
	var current strings.Builder
	depth, group, groups := 0, 0, 0
	flush := func() {
		if current.Len() > 0 {
			tokens = append(tokens, nameToken{text: current.String(), group: group})
			current.Reset()
		}
	}
	runes := []rune(strings.ToUpper(name))
	for i, r := range runes {
		decimalPoint := r == '.' && current.Len() > 0 && unicode.IsDigit(runes[i-1]) && i+1 < len(runes) && unicode.IsDigit(runes[i+1])
		if unicode.IsLetter(r) || unicode.IsDigit(r) || decimalPoint {
			current.WriteRune(r)
			continue
		}
		flush()
		switch r {
		case '(', '[':
			if depth == 0 {
				groups++
				group = groups
			}
			depth++
		case ')', ']':
			depth = max(depth-1, 0)
			if depth == 0 {
				group = 0
			}
		}
	}
	flush()
	return tokens
}

func isFormatMarker(text string) bool {
	rate, isKHz := strings.CutSuffix(text, "KHZ")
	return formatMarkers[text] || isKHz && rate != "" && strings.Trim(rate, "0123456789.") == ""
}

func isFormatWord(text string) bool {
	return isFormatMarker(text) || musicCodecs[text] || mp3Bitrates[text] || sampleRates[text] || text == "16" || text == "24"
}

func isYear(text string) bool {
	return len(text) == 4 && (strings.HasPrefix(text, "19") || strings.HasPrefix(text, "20")) && strings.Trim(text, "0123456789") == ""
}

type formatGroup struct {
	onlyFormat bool
	hasFormat  bool
}

func formatGroups(tokens []nameToken) map[int]formatGroup {
	groups := map[int]formatGroup{}
	for _, token := range tokens {
		if token.group == 0 {
			continue
		}
		group, seen := groups[token.group]
		group.onlyFormat = (group.onlyFormat || !seen) && (isFormatWord(token.text) || isYear(token.text))
		group.hasFormat = group.hasFormat || isFormatWord(token.text)
		groups[token.group] = group
	}
	return groups
}

func formatTokens(tokens []nameToken) []bool {
	groups := formatGroups(tokens)
	counts := make([]bool, len(tokens))
	for start := 0; start < len(tokens); {
		if group := tokens[start].group; group != 0 {
			counts[start] = groups[group].onlyFormat
			start++
			continue
		}
		end := start
		for end < len(tokens) && tokens[end].group == 0 && isFormatWord(tokens[end].text) {
			end++
		}
		if end == start {
			start++
			continue
		}
		afterFormat := start > 0 && groups[tokens[start-1].group].onlyFormat
		beforeFormat := end < len(tokens) && groups[tokens[end].group].onlyFormat && groups[tokens[end].group].hasFormat
		reads := afterFormat || beforeFormat || slices.ContainsFunc(tokens[start:end], func(token nameToken) bool { return isFormatMarker(token.text) })
		for i := start; i < end; i++ {
			counts[i] = reads
		}
		start = end
	}
	return counts
}

func readMusicFormat(name string) musicFormat {
	tokens := nameTokens(name)
	var format musicFormat
	for i, counts := range formatTokens(tokens) {
		if !counts {
			continue
		}
		switch text := tokens[i].text; {
		case musicCodecs[text]:
			format.codec = text
		case i > 0 && bitDepthAt(tokens, i-1) != 0:
		case mp3Bitrates[text]:
			format.bitrate = text
		case bitDepthAt(tokens, i) != 0:
			format.bitDepth = bitDepthAt(tokens, i)
		}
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
	statesDepth := next == "BIT" || sampleRates[strings.TrimSuffix(next, "KHZ")]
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
