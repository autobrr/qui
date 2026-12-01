// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package releases

import (
	"slices"
	"strconv"
	"strings"

	"github.com/autobrr/rls"

	"github.com/autobrr/qui/pkg/stringutils"
)

func SeasonPackKey(r *rls.Release) string {
	return strings.Join([]string{
		stringutils.NormalizeForMatching(r.Title),
		strconv.Itoa(r.Series),
		JoinUpperSortedUnique(r.Cut),
		JoinUpperSortedUnique(r.Other),
		JoinUpperSortedUnique(r.Language),
		strings.ToUpper(strings.TrimSpace(r.Resolution)),
		NormalizeSource(r.Source),
		JoinNormalizedCodecSlice(r.Codec),
		JoinUpperSortedUnique(r.Audio),
		strings.ToUpper(strings.TrimSpace(r.Channels)),
		JoinUpperSortedUnique(r.HDR),
		strings.ToUpper(strings.TrimSpace(r.Group)),
	}, "|")
}

func JoinUpperSortedUnique(slice []string) string {
	out := make([]string, 0, len(slice))
	for _, s := range slice {
		if n := strings.ToUpper(strings.TrimSpace(s)); n != "" {
			out = append(out, n)
		}
	}
	slices.Sort(out)
	return strings.Join(slices.Compact(out), " ")
}
