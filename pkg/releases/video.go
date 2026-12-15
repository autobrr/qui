// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package releases

import (
	"path"
	"slices"
	"strings"
)

func IsVideoExtension(ext string) bool {
	switch ext {
	case ".mkv", ".mp4", ".avi", ".ts", ".m2ts", ".wmv", ".flv", ".mov":
		return true
	}
	return false
}

var DefaultIgnoredPathKeywords = []string{
	"sample",
	"!sample",
	"proof",
	"extras",
	"bonus",
	"trailer",
	"featurette",
}

func IsExtra(lower string) bool {
	dir, base := path.Split(lower)
	for segment := range strings.SplitSeq(dir, "/") {
		if slices.Contains(DefaultIgnoredPathKeywords, segment) || slices.Contains(DefaultIgnoredPathKeywords, strings.TrimSuffix(segment, "s")) ||
			slices.Contains(DefaultIgnoredPathKeywords, strings.TrimSuffix(segment, "es")) {
			return true
		}
	}
	stem := strings.TrimSuffix(base, path.Ext(base))
	for _, keyword := range DefaultIgnoredPathKeywords {
		if after, ok := strings.CutPrefix(stem, keyword); ok && (strings.TrimLeft(after, "0123456789") == "" || strings.HasPrefix(after, "-")) {
			return true
		}
		if before, ok := strings.CutSuffix(stem, keyword); ok && before != "" && strings.IndexByte("-._ ", before[len(before)-1]) >= 0 {
			return true
		}
	}
	return false
}
