// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package arr

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

const fakeArrAPIKey = "fake-sonarr-api-key-0000"

type redirectTransport struct {
	location        string
	body            string
	redirectedHeads http.Header
}

func (rt *redirectTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Host == "127.0.0.1:8989" && r.URL.Scheme == "http" {
		header := http.Header{}
		header.Set("Location", rt.location)
		return &http.Response{StatusCode: http.StatusFound, Header: header, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
	}
	rt.redirectedHeads = r.Header.Clone()
	return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(rt.body)), Request: r}, nil
}

func TestAPIKeyFollowsRedirectOnlyOnArrHost(t *testing.T) {
	t.Parallel()

	calls := []struct {
		name string
		body string
		call func(context.Context, *Client) error
	}{
		{name: "Ping", body: `{"appName":"Sonarr"}`, call: func(ctx context.Context, c *Client) error {
			return c.Ping(ctx)
		}},
		{name: "ParseTitleLookupResult", body: "{}", call: func(ctx context.Context, c *Client) error {
			_, err := c.ParseTitleLookupResult(ctx, "Fake Show S01E01 1080p WEB-DL-FAKEGRP")
			return err
		}},
		{name: "GetSonarrSeasonEpisodes", body: "[]", call: func(ctx context.Context, c *Client) error {
			_, err := c.GetSonarrSeasonEpisodes(ctx, 7, 1)
			return err
		}},
	}
	redirects := []struct {
		name     string
		location string
		wantKey  string
	}{
		{name: "other host", location: "http://sso.example.invalid/login", wantKey: ""},
		{name: "same host over https", location: "https://127.0.0.1:8989/api/v3/system/status/", wantKey: fakeArrAPIKey},
		{name: "same host on another port", location: "https://127.0.0.1:9898/api/v3/system/status", wantKey: fakeArrAPIKey},
	}

	for _, call := range calls {
		for _, redirect := range redirects {
			t.Run(call.name+"/"+redirect.name, func(t *testing.T) {
				t.Parallel()

				transport := &redirectTransport{location: redirect.location, body: call.body}
				client := NewClient("http://127.0.0.1:8989", fakeArrAPIKey, nil, nil, models.ArrInstanceTypeSonarr, 15)
				client.httpClient.Transport = transport

				require.NoError(t, call.call(t.Context(), client))
				require.NotNil(t, transport.redirectedHeads, "redirect target got no request")
				require.Equal(t, redirect.wantKey, transport.redirectedHeads.Get("X-Api-Key"))
			})
		}
	}
}

type loopTransport struct{}

func (loopTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	header := http.Header{}
	header.Set("Location", "/api/v3/system/status")
	return &http.Response{StatusCode: http.StatusFound, Header: header, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
}

func TestRedirectLoopStopsAfterTenHops(t *testing.T) {
	t.Parallel()

	client := NewClient("http://127.0.0.1:8989", fakeArrAPIKey, nil, nil, models.ArrInstanceTypeSonarr, 15)
	client.httpClient.Transport = loopTransport{}

	require.ErrorContains(t, client.Ping(t.Context()), "stopped after 10 redirects")
}
