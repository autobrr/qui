// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"slices"
	"strings"

	"github.com/autobrr/qui/internal/secrets"
)

type hiddenURLsError struct {
	err  error
	text string
}

func (e hiddenURLsError) Error() string {
	return e.text
}

func (e hiddenURLsError) Unwrap() error {
	return e.err
}

func hideURLs(err error, urls []string) error {
	pairs := make([]string, 0, 2*len(urls))
	for _, url := range slices.SortedFunc(slices.Values(urls), func(a, b string) int { return cmp.Compare(len(b), len(a)) }) {
		pairs = append(pairs, url, secrets.StandIn(url))
	}
	return hiddenURLsError{err: err, text: strings.NewReplacer(pairs...).Replace(err.Error())}
}
