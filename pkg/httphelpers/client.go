// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package httphelpers

import (
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"
)

const maxRedirects = 10

var headersForAnyHost = []string{"Accept", "Accept-Encoding", "Accept-Language", "Content-Type", "User-Agent"}

func NewClient(timeout time.Duration, transport http.RoundTripper) *http.Client {
	return &http.Client{Timeout: timeout, Transport: transport, CheckRedirect: KeepCredentialsOnHost}
}

func KeepCredentialsOnHost(req *http.Request, via []*http.Request) error {
	req.Header.Del("Referer")
	if !strings.EqualFold(req.URL.Hostname(), via[0].URL.Hostname()) {
		for name := range req.Header {
			if !slices.Contains(headersForAnyHost, http.CanonicalHeaderKey(name)) {
				delete(req.Header, name)
			}
		}
	}
	if len(via) >= maxRedirects {
		return errors.New("stopped after 10 redirects")
	}
	return nil
}
