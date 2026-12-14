// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package infohash

import (
	"cmp"
	"hash/maphash"
	"strconv"
	"strings"
)

var (
	hiddenOrderSeed  = maphash.MakeSeed()
	hiddenDigestSeed = maphash.MakeSeed()
)

func HiddenDigest(hash string) string {
	if hash == "" {
		return ""
	}
	return strconv.FormatUint(maphash.String(hiddenDigestSeed, strings.ToLower(hash)), 16)
}

func HiddenOrderKey(hash string) uint64 {
	return maphash.String(hiddenOrderSeed, strings.ToLower(hash))
}

func CompareHidden(a, b string) int {
	return cmp.Or(cmp.Compare(HiddenOrderKey(a), HiddenOrderKey(b)), strings.Compare(a, b))
}

func Compare(hidden bool) func(a, b string) int {
	if hidden {
		return CompareHidden
	}
	return strings.Compare
}
