// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

const fakeJackettAPIKey = "fake-jackett-api-key-0000"

func isIndexerIDSegment(s string) bool {
	if s == "" || s == "." || s == ".." {
		return false
	}
	for _, r := range s {
		ok := r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == '.'
		if !ok {
			return false
		}
	}
	return true
}

func FuzzBuildURLKeepsBaseAndQuery(f *testing.F) {
	f.Add("", "1337x", "t", "search", "q", "Some Show S01", false)
	f.Add("/jackett", "all", "apikey", "abc", "cat", "5000,5030", false)
	f.Add("/my%20jackett/", "tracker", "q", "a&b=c#d?e", "q", "x y+z", false)
	f.Add("/prowlarr/1/api", "", "q", "%zz;\x00\xff", "t", "", true)
	f.Add("/a%2Fb", "x", "", "", "k", "v", false)
	f.Add("/%2F", "0", "", "0", "0", "0", false)

	f.Fuzz(func(t *testing.T, basePath, endpoint, key1, value1, key2, value2 string, direct bool) {
		host := "http://127.0.0.1:9117" + basePath
		base, err := url.Parse(host)
		if err != nil || base.Host != "127.0.0.1:9117" || base.RawQuery != "" || base.ForceQuery || base.Fragment != "" || base.User != nil {
			t.Skip()
		}
		if direct {
			endpoint = ""
		} else if !isIndexerIDSegment(endpoint) {
			t.Skip()
		}

		params := map[string]string{key1: value1, key2: value2}
		c := NewClient(Config{Host: host, DirectMode: direct})
		raw, err := c.buildURL(endpoint, params)
		if err != nil {
			t.Fatalf("buildURL(%q, %q) failed on a host that parses: %v", host, endpoint, err)
		}

		got, err := url.Parse(raw)
		if err != nil {
			t.Fatalf("buildURL output %q does not parse: %v", raw, err)
		}
		if got.Scheme != "http" || got.Host != "127.0.0.1:9117" {
			t.Fatalf("buildURL(%q) = %q, lost scheme or host", host, raw)
		}

		wantPath := base.EscapedPath()
		if !direct {
			wantPath = strings.TrimSuffix(path.Clean("/"+base.EscapedPath()), "/") + "/api/v2.0/indexers/" + endpoint
		}
		if got.EscapedPath() != wantPath {
			t.Fatalf("buildURL(%q, %q) path = %q, want %q", host, endpoint, got.EscapedPath(), wantPath)
		}

		wantQuery := url.Values{}
		for k, v := range params {
			wantQuery.Set(k, v)
		}
		if gotQuery := got.Query(); !reflect.DeepEqual(gotQuery, wantQuery) {
			t.Fatalf("buildURL query = %v, want %v (raw %q)", gotQuery, wantQuery, raw)
		}
	})
}

func FuzzBuildURLAnyHostGivesAParseableURL(f *testing.F) {
	f.Add("http://127.0.0.1:9117", "1337x", fakeJackettAPIKey)
	f.Add("http://a b", "x", fakeJackettAPIKey)
	f.Add("http://[::1", "x", fakeJackettAPIKey)
	f.Add("%zz", "x", fakeJackettAPIKey)
	f.Add("", "", "")

	f.Fuzz(func(t *testing.T, host, endpoint, apiKey string) {
		c := NewClient(Config{Host: host})
		raw, err := c.buildURL(endpoint, map[string]string{"apikey": apiKey})
		if _, parseErr := url.Parse(host); parseErr != nil {
			if err == nil || err.Error() != "invalid host: the base URL does not parse" {
				t.Fatalf("buildURL(%q, %q) = %q, %v; want the fixed invalid host error", host, endpoint, raw, err)
			}
			return
		}
		if err != nil {
			t.Fatalf("buildURL(%q, %q) failed on a host that parses: %v", host, endpoint, err)
		}
		if _, err := http.NewRequestWithContext(t.Context(), http.MethodGet, raw, nil); err != nil {
			t.Fatalf("buildURL(%q, %q) = %q, which the request builder rejects: %v", host, endpoint, raw, err)
		}
	})
}

func FuzzDecodeRssResponse(f *testing.F) {
	f.Add([]byte(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><item><title>Show.S01E01.1080p.WEB-GRP</title></item></channel></rss>`), "")
	f.Add([]byte(`<?xml version="1.0" encoding="UTF-8"?><error code="429">Too many requests</error>`), "41")
	f.Add([]byte(`<error code="100" description="Invalid API Key"/>`), "")
	f.Add([]byte(``), "")
	f.Add([]byte(`<html>`), "")
	f.Add([]byte("<rss><channel><item><attr name=\"seeders\" value=\"\xff\"/></item></channel></rss>"), "")

	f.Fuzz(func(t *testing.T, body []byte, retryAfter string) {
		header := http.Header{}
		header.Set("Retry-After", retryAfter)
		resp := &http.Response{Header: header, Body: io.NopCloser(bytes.NewReader(body))}

		rss, err := decodeRssResponse(resp)

		var probe TorznabError
		rootIsError := xml.Unmarshal(body, &probe) == nil
		torznabErr, isTorznab := errors.AsType[*TorznabError](err)
		if rootIsError != isTorznab {
			t.Fatalf("body %q: root <error> = %v, but torznab error returned = %v (err %v)", body, rootIsError, isTorznab, err)
		}
		if isTorznab {
			if torznabErr.RetryAfter != header.Get("Retry-After") {
				t.Fatalf("RetryAfter = %q, want %q", torznabErr.RetryAfter, header.Get("Retry-After"))
			}
			if !reflect.DeepEqual(rss, Rss{}) {
				t.Fatalf("torznab error came with a non-empty feed %+v", rss)
			}
		}
	})
}

type connTracker struct {
	mu     sync.Mutex
	open   map[net.Conn]bool
	waiter chan struct{}
}

func newTrackedServer(t *testing.T, handler http.Handler) (*httptest.Server, *connTracker) {
	t.Helper()
	tracker := &connTracker{open: map[net.Conn]bool{}}
	server := httptest.NewUnstartedServer(handler)
	server.Config.ConnState = func(c net.Conn, state http.ConnState) {
		tracker.mu.Lock()
		defer tracker.mu.Unlock()
		switch state {
		case http.StateNew:
			tracker.open[c] = true
		case http.StateClosed, http.StateHijacked:
			delete(tracker.open, c)
			if len(tracker.open) == 0 && tracker.waiter != nil {
				close(tracker.waiter)
				tracker.waiter = nil
			}
		case http.StateActive, http.StateIdle:
		}
	}
	server.Start()
	t.Cleanup(server.Close)
	return server, tracker
}

func (c *connTracker) allClosed() <-chan struct{} {
	c.mu.Lock()
	defer c.mu.Unlock()
	ch := make(chan struct{})
	if len(c.open) == 0 {
		close(ch)
	} else {
		c.waiter = ch
	}
	return ch
}

func TestEveryResponseBranchReleasesItsConnection(t *testing.T) {
	t.Parallel()

	responses := []struct {
		name   string
		status int
		body   string
	}{
		{name: "feed", status: http.StatusOK, body: `<rss version="2.0"><channel><item><title>Show.S01E01.1080p.WEB-GRP</title></item></channel></rss>`},
		{name: "indexers", status: http.StatusOK, body: `<indexers><indexer id="x" configured="true"><title>X</title></indexer></indexers>`},
		{name: "torznab error", status: http.StatusOK, body: `<error code="429">Too many requests</error>`},
		{name: "garbage", status: http.StatusOK, body: strings.Repeat("not xml ", 4096)},
		{name: "not found", status: http.StatusNotFound, body: strings.Repeat("missing ", 4096)},
		{name: "rate limited", status: http.StatusTooManyRequests, body: `<error code="429">Too many requests</error>`},
	}
	calls := []struct {
		name string
		call func(context.Context, *Client) error
	}{
		{name: "GetIndexersCtx", call: func(ctx context.Context, c *Client) error { _, err := c.GetIndexersCtx(ctx); return err }},
		{name: "GetTorrentsCtx", call: func(ctx context.Context, c *Client) error {
			_, err := c.GetTorrentsCtx(ctx, "tracker", map[string]string{})
			return err
		}},
		{name: "SearchDirectCtx", call: func(ctx context.Context, c *Client) error {
			_, err := c.SearchDirectCtx(ctx, "query", map[string]string{})
			return err
		}},
	}

	for _, response := range responses {
		for _, call := range calls {
			t.Run(response.name+"/"+call.name, func(t *testing.T) {
				t.Parallel()
				server, tracker := newTrackedServer(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					w.WriteHeader(response.status)
					_, _ = w.Write([]byte(response.body))
				}))
				client := NewClient(Config{Host: server.URL, APIKey: fakeJackettAPIKey, DirectMode: call.name == "SearchDirectCtx"})
				for range 5 {
					_ = call.call(t.Context(), client)
				}
				client.http.CloseIdleConnections()

				select {
				case <-tracker.allClosed():
				case <-time.After(2 * time.Second):
					t.Fatal("a connection stayed open after its response")
				}
			})
		}
	}
}

func TestClientErrorsNeverContainAPIKey(t *testing.T) {
	t.Parallel()

	refused := httptest.NewServer(http.NotFoundHandler())
	refusedURL := refused.URL
	refused.Close()

	scenarios := []struct {
		name    string
		timeout time.Duration
		host    func(t *testing.T) string
	}{
		{
			name:    "connection refused",
			timeout: time.Minute,
			host:    func(*testing.T) string { return refusedURL },
		},
		{
			name:    "redirect to a refused host with the key",
			timeout: time.Minute,
			host: func(t *testing.T) string {
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					http.Redirect(w, r, refusedURL+"/next?"+r.URL.RawQuery, http.StatusFound)
				}))
				t.Cleanup(server.Close)
				return server.URL
			},
		},
		{
			name:    "context canceled mid request",
			timeout: 300 * time.Millisecond,
			host: func(t *testing.T) string {
				server := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
					<-r.Context().Done()
				}))
				t.Cleanup(server.Close)
				return server.URL
			},
		},
		{
			name:    "server error",
			timeout: time.Minute,
			host: func(t *testing.T) string {
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					http.Error(w, "boom", http.StatusBadGateway)
				}))
				t.Cleanup(server.Close)
				return server.URL
			},
		},
	}
	calls := []struct {
		name string
		call func(context.Context, *Client) error
	}{
		{name: "GetIndexersCtx", call: func(ctx context.Context, c *Client) error { _, err := c.GetIndexersCtx(ctx); return err }},
		{name: "GetTorrentsCtx", call: func(ctx context.Context, c *Client) error {
			_, err := c.GetTorrentsCtx(ctx, "tracker", map[string]string{})
			return err
		}},
		{name: "SearchDirectCtx", call: func(ctx context.Context, c *Client) error {
			_, err := c.SearchDirectCtx(ctx, "query", map[string]string{})
			return err
		}},
	}

	for _, scenario := range scenarios {
		for _, call := range calls {
			t.Run(scenario.name+"/"+call.name, func(t *testing.T) {
				t.Parallel()
				host := scenario.host(t)
				ctx, cancel := context.WithTimeout(t.Context(), scenario.timeout)
				t.Cleanup(cancel)
				client := NewClient(Config{Host: host, APIKey: fakeJackettAPIKey, DirectMode: call.name == "SearchDirectCtx"})
				err := call.call(ctx, client)
				if err == nil {
					t.Fatal("error = nil, want a failure")
				}
				if strings.Contains(err.Error(), fakeJackettAPIKey) {
					t.Fatalf("error leaks the API key: %v", err)
				}
			})
		}
	}
}
