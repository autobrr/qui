// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package problemreport

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNewServiceHandsOutTheBrrbinAddressWithoutItsUserinfo(t *testing.T) {
	for _, tc := range []struct {
		configured, requests, handedOut string
	}{
		{"https://reporter:secret-pass@bin.example.test/brrbin/", "https://reporter:secret-pass@bin.example.test/brrbin", "https://bin.example.test/brrbin"},
		{"https://bin.example.test", "https://bin.example.test", "https://bin.example.test"},
		{"http://127.0.0.1:17899/", "http://127.0.0.1:17899", "http://127.0.0.1:17899"},
		{"http://[::1", "http://[::1", ""},
	} {
		s := NewService(tc.configured, &http.Client{}, nil, Sources{})
		assert.Equal(t, tc.requests, s.baseURL, tc.configured)
		assert.Equal(t, tc.handedOut, s.brrbinURL, tc.configured)
	}
}
