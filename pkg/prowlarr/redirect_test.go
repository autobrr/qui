// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package prowlarr

import (
	"context"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

const fakeAPIKey = "fake-prowlarr-api-key-0000"

type redirectTransport struct {
	location        string
	body            string
	redirectedHeads http.Header
}

func (rt *redirectTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Host == "127.0.0.1:9696" && r.URL.Scheme == "http" {
		header := http.Header{}
		header.Set("Location", rt.location)
		return &http.Response{StatusCode: http.StatusFound, Header: header, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
	}
	rt.redirectedHeads = r.Header.Clone()
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(rt.body)), Request: r}, nil
}

func TestAPIKeyFollowsRedirectOnlyOnProwlarrHost(t *testing.T) {
	t.Parallel()

	calls := []struct {
		name string
		body string
		call func(context.Context, *Client) error
	}{
		{name: "GetIndexers", body: "[]", call: func(ctx context.Context, c *Client) error {
			_, err := c.GetIndexers(ctx)
			return err
		}},
		{name: "GetIndexer", body: "{}", call: func(ctx context.Context, c *Client) error {
			_, err := c.GetIndexer(ctx, 7)
			return err
		}},
		{name: "GetIndexerStatus", body: "[]", call: func(ctx context.Context, c *Client) error {
			_, err := c.GetIndexerStatus(ctx)
			return err
		}},
	}
	redirects := []struct {
		name     string
		location string
		wantKey  string
	}{
		{name: "other host", location: "http://sso.example.invalid/login", wantKey: ""},
		{name: "same host over https", location: "https://127.0.0.1:9696/api/v1/indexer/", wantKey: fakeAPIKey},
		{name: "same host on another port", location: "https://127.0.0.1:6969/api/v1/indexer", wantKey: fakeAPIKey},
	}

	for _, call := range calls {
		for _, redirect := range redirects {
			t.Run(call.name+"/"+redirect.name, func(t *testing.T) {
				t.Parallel()

				transport := &redirectTransport{location: redirect.location, body: call.body}
				client := NewClient(Config{
					Host:       "http://127.0.0.1:9696",
					APIKey:     fakeAPIKey,
					HTTPClient: &http.Client{Transport: transport},
				})

				if err := call.call(t.Context(), client); err != nil {
					t.Fatalf("%s() error = %v", call.name, err)
				}
				if transport.redirectedHeads == nil {
					t.Fatal("redirect target got no request")
				}
				if got := transport.redirectedHeads.Get("X-Api-Key"); got != redirect.wantKey {
					t.Errorf("X-Api-Key at %s = %q, want %q", redirect.location, got, redirect.wantKey)
				}
			})
		}
	}
}

func TestSearchRedirectDoesNotCarryAPIKeyInReferer(t *testing.T) {
	t.Parallel()

	transport := &redirectTransport{location: "http://sso.example.invalid/login", body: "<rss></rss>"}
	client := NewClient(Config{
		Host:       "http://127.0.0.1:9696",
		APIKey:     fakeAPIKey,
		HTTPClient: &http.Client{Transport: transport},
	})

	if _, err := client.SearchIndexer(t.Context(), "7", nil); err != nil {
		t.Fatalf("SearchIndexer() error = %v", err)
	}
	if transport.redirectedHeads == nil {
		t.Fatal("redirect target got no request")
	}
	if got := transport.redirectedHeads.Get("Referer"); got != "" {
		t.Errorf("Referer = %q, want none", got)
	}
}

type hopsTransport struct {
	hops int
	sent int
}

func (rt *hopsTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	rt.sent++
	if rt.sent <= rt.hops {
		header := http.Header{}
		header.Set("Location", "/api/v1/indexer")
		return &http.Response{StatusCode: http.StatusFound, Header: header, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
	}
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("[]")), Request: r}, nil
}

func TestRedirectLimitMatchesGoDefault(t *testing.T) {
	t.Parallel()

	tests := []struct {
		hops    int
		wantErr bool
	}{
		{hops: 9, wantErr: false},
		{hops: 10, wantErr: true},
	}

	for _, tt := range tests {
		t.Run(strconv.Itoa(tt.hops), func(t *testing.T) {
			t.Parallel()

			client := NewClient(Config{
				Host:       "http://127.0.0.1:9696",
				APIKey:     fakeAPIKey,
				HTTPClient: &http.Client{Transport: &hopsTransport{hops: tt.hops}},
			})

			_, err := client.GetIndexers(t.Context())
			if tt.wantErr && (err == nil || !strings.Contains(err.Error(), "stopped after 10 redirects")) {
				t.Fatalf("GetIndexers() after %d redirects error = %v, want the redirect limit", tt.hops, err)
			}
			if !tt.wantErr && err != nil {
				t.Fatalf("GetIndexers() after %d redirects error = %v, want nil", tt.hops, err)
			}
		})
	}
}
