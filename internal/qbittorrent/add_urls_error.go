// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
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

func hideURL(err error, url string) error {
	return hiddenURLsError{err: err, text: strings.ReplaceAll(err.Error(), url, secrets.StandIn(url))}
}
