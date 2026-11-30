// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package prowlarr

import (
	"context"
	"io"
	"net/http"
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

type loopTransport struct{}

func (loopTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	header := http.Header{}
	header.Set("Location", "/api/v1/indexer")
	return &http.Response{StatusCode: http.StatusFound, Header: header, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
}

func TestRedirectLoopStopsAfterTenHops(t *testing.T) {
	t.Parallel()

	client := NewClient(Config{
		Host:       "http://127.0.0.1:9696",
		APIKey:     fakeAPIKey,
		HTTPClient: &http.Client{Transport: loopTransport{}},
	})

	_, err := client.GetIndexers(t.Context())
	if err == nil || !strings.Contains(err.Error(), "stopped after 10 redirects") {
		t.Fatalf("GetIndexers() error = %v, want the redirect limit", err)
	}
}
