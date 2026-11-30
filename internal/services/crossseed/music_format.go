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

func readMusicFormat(name string) musicFormat {
	tokens := strings.FieldsFunc(strings.ToUpper(name), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
	var format musicFormat
	for i, token := range tokens {
		nextIsBit := i+1 < len(tokens) && tokens[i+1] == "BIT"
		switch {
		case musicCodecs[token]:
			format.codec = token
		case mp3Bitrates[token]:
			format.bitrate = token
		case token == "24BIT", token == "24" && nextIsBit:
			format.bitDepth = 24
		case token == "16BIT", token == "16" && nextIsBit:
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
	if announced.release.Artist != "" && local.release != nil && local.release.Artist == "" && localFormat.codec == "" {
		return musicArtistMissingReason
	}
	return ""
}
