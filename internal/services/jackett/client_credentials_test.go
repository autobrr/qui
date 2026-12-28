// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

type recordingTransport struct {
	location string
	body     string
	requests []*http.Request
}

func (rt *recordingTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	rt.requests = append(rt.requests, r)
	resp := &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(rt.body)), Request: r}
	if rt.location != "" && len(rt.requests) == 1 {
		resp.StatusCode = http.StatusFound
		resp.Header.Set("Location", rt.location)
	}
	return resp, nil
}

func TestDownloadSendsCredentialsOnlyToIndexerHost(t *testing.T) {
	t.Parallel()

	user, pass := "test-user", "test-basic-pass"
	tests := []struct {
		name     string
		baseURL  string
		link     string
		wantSent bool
	}{
		{name: "same host", baseURL: "http://indexer.example.invalid:9117", link: "http://INDEXER.example.invalid:9117/dl/1", wantSent: true},
		{name: "relative link", baseURL: "http://indexer.example.invalid:9117", link: "/dl/1", wantSent: true},
		{name: "http link of an https indexer", baseURL: "https://indexer.example.invalid/jackett", link: "http://indexer.example.invalid/jackett/dl/1", wantSent: true},
		{name: "link without the default port of the base URL", baseURL: "https://indexer.example.invalid:443", link: "https://indexer.example.invalid/dl/1", wantSent: true},
		{name: "other host", baseURL: "http://indexer.example.invalid:9117", link: "http://other.example.invalid:9117/dl/1"},
		{name: "other port", baseURL: "http://indexer.example.invalid:9117", link: "http://indexer.example.invalid:9999/dl/1"},
		{name: "indexer host as user name", baseURL: "http://indexer.example.invalid", link: "http://indexer.example.invalid@other.example.invalid/dl/1"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			transport := &recordingTransport{body: testTorrentPayload}
			client := NewClient(tt.baseURL, "test-api-secret", &user, &pass, models.TorznabBackendJackett, 5)
			client.httpClient.Transport = transport

			_, err := client.Download(t.Context(), tt.link)
			require.NoError(t, err)
			require.Len(t, transport.requests, 1)

			_, gotPass, _ := transport.requests[0].BasicAuth()
			gotKey := transport.requests[0].URL.Query().Get("apikey")
			if tt.wantSent {
				assert.Equal(t, "test-api-secret", gotKey)
				assert.Equal(t, pass, gotPass)
				return
			}
			assert.Empty(t, gotKey)
			assert.NotEqual(t, pass, gotPass)
		})
	}
}

func TestIndexerRedirectDoesNotCarryAPIKeyInReferer(t *testing.T) {
	t.Parallel()

	const baseURL = "http://indexer.example.invalid:9117"
	tests := []struct {
		name    string
		backend models.TorznabBackend
		body    string
		call    func(*testing.T, *Client) error
	}{
		{name: "download", backend: models.TorznabBackendJackett, body: testTorrentPayload, call: func(t *testing.T, c *Client) error {
			_, err := c.Download(t.Context(), baseURL+"/dl/1")
			return err
		}},
		{name: "prowlarr caps", backend: models.TorznabBackendProwlarr, body: "<caps></caps>", call: func(t *testing.T, c *Client) error {
			_, err := c.FetchCaps(t.Context(), "1")
			return err
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			transport := &recordingTransport{location: "http://other.example.invalid/landing", body: tt.body}
			client := NewClient(baseURL, "test-api-secret", nil, nil, tt.backend, 5)
			client.httpClient.Transport = transport

			require.NoError(t, tt.call(t, client))
			require.Len(t, transport.requests, 2)
			assert.Equal(t, "test-api-secret", transport.requests[0].URL.Query().Get("apikey"))
			assert.Equal(t, "other.example.invalid", transport.requests[1].URL.Host)
			assert.Empty(t, transport.requests[1].Header.Get("Referer"))
		})
	}
}
