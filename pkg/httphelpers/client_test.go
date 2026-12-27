// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package httphelpers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

type redirectOnce struct {
	location string
	followed http.Header
}

func (rt *redirectOnce) RoundTrip(r *http.Request) (*http.Response, error) {
	answer := httptest.NewRecorder()
	if r.URL.String() == "http://service.example.invalid/api?apikey=in-the-query" {
		answer.Header().Set("Location", rt.location)
		answer.WriteHeader(http.StatusFound)
	} else {
		rt.followed = r.Header.Clone()
	}
	response := answer.Result()
	response.Request = r
	return response, nil
}

func TestClientKeepsCredentialsOnTheirHost(t *testing.T) {
	t.Parallel()
	credentials := []string{"X-Api-Key", "X-Install-Key", "Authorization", "Cookie"}
	tests := []struct {
		name, location string
		keeps          bool
	}{
		{"the same host over https", "https://service.example.invalid/api", true},
		{"the same host on another port", "http://service.example.invalid:8080/api", true},
		{"another host", "http://other.example.invalid/login", false},
		{"a subdomain", "http://sso.service.example.invalid/login", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			transport := &redirectOnce{location: tt.location}
			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://service.example.invalid/api?apikey=in-the-query", http.NoBody)
			require.NoError(t, err)
			req.Header.Set("User-Agent", "qui")
			for _, name := range credentials {
				req.Header.Set(name, "made-up")
			}

			resp, err := NewClient(time.Minute, transport).Do(req)
			require.NoError(t, err)
			require.NoError(t, resp.Body.Close())

			require.Equal(t, "qui", transport.followed.Get("User-Agent"))
			require.Empty(t, transport.followed.Get("Referer"))
			for _, name := range credentials {
				require.Equal(t, tt.keeps, strings.Contains(transport.followed.Get(name), "made-up"), name)
			}
		})
	}
}

type redirectForever struct{ requests int }

func (rt *redirectForever) RoundTrip(r *http.Request) (*http.Response, error) {
	rt.requests++
	answer := httptest.NewRecorder()
	answer.Header().Set("Location", r.URL.String())
	answer.WriteHeader(http.StatusFound)
	response := answer.Result()
	response.Request = r
	return response, nil
}

func TestClientStopsARedirectLoopAfterTenRequests(t *testing.T) {
	t.Parallel()
	transport := &redirectForever{}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://service.example.invalid/api", http.NoBody)
	require.NoError(t, err)

	resp, err := NewClient(time.Minute, transport).Do(req)
	if resp != nil {
		require.NoError(t, resp.Body.Close())
	}

	require.ErrorContains(t, err, "stopped after 10 redirects")
	require.Equal(t, 10, transport.requests)
}
