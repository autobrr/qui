// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package prowlarr

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path"
	"reflect"
	"strings"
	"testing"
	"time"
)

const fakeProwlarrAPIKey = "fake-prowlarr-api-key-0000"

type recordingTransport struct {
	status int
	body   []byte
	got    *http.Request
}

func (rt *recordingTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	rt.got = r
	return &http.Response{
		StatusCode: rt.status,
		Header:     http.Header{},
		Body:       io.NopCloser(bytes.NewReader(rt.body)),
		Request:    r,
	}, nil
}

func isIndexerID(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if (r < '0' || r > '9') && (r < 'a' || r > 'z') && (r < 'A' || r > 'Z') {
			return false
		}
	}
	return true
}

func FuzzSearchIndexerRequest(f *testing.F) {
	f.Add("", "14", "q", "Some Show S01", "t", "tvsearch", fakeProwlarrAPIKey)
	f.Add("/prowlarr/", "1", "apikey", "caller-key", "cat", "5000,5030", fakeProwlarrAPIKey)
	f.Add("/my%20prowlarr", "7", "t", "  ", "q", "a&b=c#d?e;%zz", "")
	f.Add("/a%2Fb", "2", "", "", "imdbid", "\xff\x00", "")
	f.Add("/%2F", "0", "", "", "", "", "")

	f.Fuzz(func(t *testing.T, basePath, indexerID, key1, value1, key2, value2, apiKey string) {
		host := "http://127.0.0.1:9696" + basePath
		base, err := url.Parse(strings.TrimRight(host, "/"))
		if err != nil || base.Host != "127.0.0.1:9696" || base.RawQuery != "" || base.ForceQuery || base.Fragment != "" || base.User != nil {
			t.Skip()
		}
		if !isIndexerID(strings.TrimSpace(indexerID)) {
			t.Skip()
		}

		transport := &recordingTransport{status: http.StatusOK, body: []byte(`<rss version="2.0"><channel></channel></rss>`)}
		client := NewClient(Config{Host: host, APIKey: apiKey, HTTPClient: &http.Client{Transport: transport}})
		params := map[string]string{key1: value1, key2: value2}
		if _, err := client.SearchIndexer(t.Context(), indexerID, params); err != nil {
			t.Fatalf("SearchIndexer error = %v", err)
		}

		got := transport.got.URL
		if got.Scheme != "http" || got.Host != "127.0.0.1:9696" {
			t.Fatalf("request went to %q, want host 127.0.0.1:9696", got)
		}
		wantPath := strings.TrimSuffix(path.Clean("/"+base.EscapedPath()), "/") + "/api/v1/indexer/" + strings.TrimSpace(indexerID) + "/newznab"
		if got.EscapedPath() != wantPath {
			t.Fatalf("path = %q, want %q", got.EscapedPath(), wantPath)
		}

		want := url.Values{}
		for k, v := range params {
			if strings.TrimSpace(v) != "" {
				want.Set(k, v)
			}
		}
		if want.Get("t") == "" {
			want.Set("t", "search")
		}
		if apiKey != "" {
			want.Set("apikey", apiKey)
		}
		if gotQuery := got.Query(); !reflect.DeepEqual(gotQuery, want) {
			t.Fatalf("query = %v, want %v (raw %q)", gotQuery, want, got.RawQuery)
		}
	})
}

func FuzzSearchIndexerBody(f *testing.F) {
	f.Add([]byte(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><item><title>Show.S01E01.1080p.WEB-GRP</title></item></channel></rss>`))
	f.Add([]byte(`<error code="100" description="Invalid API Key"/>`))
	f.Add([]byte(`  <error code="429">Too many requests</error>`))
	f.Add([]byte(`<?xml version="1.0"?><error code="429" description="x"/>`))
	f.Add([]byte(``))
	f.Add([]byte("<rss><channel><item><attr name=\"seeders\" value=\"\xff\"/></item></channel></rss>"))

	f.Fuzz(func(t *testing.T, body []byte) {
		transport := &recordingTransport{status: http.StatusOK, body: body}
		client := NewClient(Config{Host: "http://127.0.0.1:9696", HTTPClient: &http.Client{Transport: transport}})
		rss, err := client.SearchIndexer(t.Context(), "1", nil)
		if strings.HasPrefix(strings.TrimSpace(string(body)), "<error") && err == nil {
			t.Fatalf("body %q starts with <error but SearchIndexer returned a feed %+v", body, rss)
		}
	})
}

func TestProwlarrErrorsNeverContainAPIKey(t *testing.T) {
	t.Parallel()

	refused := httptest.NewServer(http.NotFoundHandler())
	refusedURL := refused.URL
	refused.Close()

	hosts := []struct {
		name string
		host func(t *testing.T) string
	}{
		{name: "connection refused", host: func(*testing.T) string { return refusedURL }},
		{name: "redirect to a refused host with the key", host: func(t *testing.T) string {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				http.Redirect(w, r, refusedURL+"/next?"+r.URL.RawQuery, http.StatusFound)
			}))
			t.Cleanup(server.Close)
			return server.URL
		}},
		{name: "context deadline mid request", host: func(t *testing.T) string {
			server := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				<-r.Context().Done()
			}))
			t.Cleanup(server.Close)
			return server.URL
		}},
		{name: "server error", host: func(t *testing.T) string {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				http.Error(w, "boom", http.StatusBadGateway)
			}))
			t.Cleanup(server.Close)
			return server.URL
		}},
	}
	calls := []struct {
		name string
		call func(context.Context, *Client) error
	}{
		{name: "SearchIndexer", call: func(ctx context.Context, c *Client) error {
			_, err := c.SearchIndexer(ctx, "14", map[string]string{"q": "query"})
			return err
		}},
		{name: "GetIndexers", call: func(ctx context.Context, c *Client) error { _, err := c.GetIndexers(ctx); return err }},
		{name: "GetIndexer", call: func(ctx context.Context, c *Client) error { _, err := c.GetIndexer(ctx, 14); return err }},
		{name: "GetIndexerStatus", call: func(ctx context.Context, c *Client) error { _, err := c.GetIndexerStatus(ctx); return err }},
	}

	for _, host := range hosts {
		for _, call := range calls {
			t.Run(host.name+"/"+call.name, func(t *testing.T) {
				t.Parallel()
				ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
				t.Cleanup(cancel)
				client := NewClient(Config{Host: host.host(t), APIKey: fakeProwlarrAPIKey})
				err := call.call(ctx, client)
				if err == nil {
					t.Fatal("error = nil, want a failure")
				}
				if strings.Contains(err.Error(), fakeProwlarrAPIKey) {
					t.Fatalf("error leaks the API key: %v", err)
				}
			})
		}
	}
}
