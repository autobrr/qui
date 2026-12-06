package gazellemusic

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"
	"unicode/utf8"

	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/pkg/infohash"
)

func fakeSiteClient(t *testing.T, host, baseURL string) *Client {
	t.Helper()
	return NewClient(testSite(t, host), "key", NewUnpacedRequestSlots(), Route{BaseURL: baseURL, Transport: sharedTransport})
}

func testSite(t *testing.T, host string) Site {
	t.Helper()
	site, ok := SiteByHost(host)
	if !ok {
		t.Fatalf("no site %q", host)
	}
	return site
}

func TestSiteRouteGoesToTheTrackerSite(t *testing.T) {
	route := SiteRoute(testSite(t, "redacted.sh"))

	if route.BaseURL != "https://redacted.sh" {
		t.Fatalf("expected the tracker site, got %q", route.BaseURL)
	}
	if route.Transport != sharedTransport {
		t.Fatalf("expected the shared transport, got %T", route.Transport)
	}
}

func TestClientTalksToATestServer(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"status":"success","response":{"group":{"id":3,"name":"Album"},"torrent":{"id":7,"size":123}}}`))
	}))
	defer server.Close()

	client := fakeSiteClient(t, "orpheus.network", server.URL)
	if client.SourceFlag() != "OPS" {
		t.Fatalf("expected the tracker identity to drive the source flag, got %q", client.SourceFlag())
	}

	result, err := client.SearchByHash(context.Background(), testHash(t))
	if err != nil {
		t.Fatalf("SearchByHash: %v", err)
	}
	if result == nil || result.TorrentID != 7 {
		t.Fatalf("expected the test server's torrent, got %+v", result)
	}
}

func fakeSiteRoute(answered *[]time.Duration, start time.Time) Route {
	return Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*answered = append(*answered, time.Since(start))
		if r.URL.Query().Get("action") == "download" {
			_, _ = w.Write([]byte("d4:infod4:name1:aee"))
			return
		}
		if r.URL.Query().Get("action") == "torrent" && r.URL.Query().Get("id") != "" {
			_, _ = w.Write([]byte(`{"status":"success","response":{"group":{"id":1,"name":"A"},"torrent":{"id":1,"size":10,"fileList":"01.flac{{{10}}}"}}}`))
			return
		}
		_, _ = w.Write([]byte(`{"status":"success","response":{}}`))
	}))}
}

func TestEveryRequestWaitsForTheSitePace(t *testing.T) {
	tests := []struct {
		host string
		want []time.Duration
	}{
		{host: "orpheus.network", want: []time.Duration{
			0,
			afterOrpheusLookup,
			afterOrpheusLookup + afterOrpheusBrowse,
			2*afterOrpheusLookup + afterOrpheusBrowse,
			2*afterOrpheusLookup + afterOrpheusBrowse + afterOrpheusDownload,
		}},
		{host: "redacted.sh", want: []time.Duration{0, time.Second, 2 * time.Second, 3 * time.Second, 4 * time.Second}},
	}
	for _, tt := range tests {
		t.Run(tt.host, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				var answered []time.Duration
				client := NewClient(testSite(t, tt.host), "key", NewRequestSlots(), fakeSiteRoute(&answered, time.Now()))

				if _, err := client.SearchByHash(t.Context(), testHash(t)); err != nil {
					t.Fatalf("SearchByHash: %v", err)
				}
				if _, err := client.SearchByFilename(t.Context(), "track"); err != nil {
					t.Fatalf("SearchByFilename: %v", err)
				}
				if _, err := client.GetTorrentDetails(t.Context(), 1); err != nil {
					t.Fatalf("GetTorrentDetails: %v", err)
				}
				if _, err := client.DownloadTorrent(t.Context(), 1, 0); err != nil {
					t.Fatalf("DownloadTorrent: %v", err)
				}
				if err := client.CheckKey(t.Context()); err != nil {
					t.Fatalf("CheckKey: %v", err)
				}

				if !slices.Equal(answered, tt.want) {
					t.Fatalf("the site answered at %v, want %v", answered, tt.want)
				}
			})
		})
	}
}

func TestRequestQueuePastDeadlineIsDeadlineExceeded(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var answered []time.Duration
		client := NewClient(testSite(t, "orpheus.network"), "key", NewRequestSlots(), fakeSiteRoute(&answered, time.Now()))
		if err := client.CheckKey(t.Context()); err != nil {
			t.Fatalf("CheckKey: %v", err)
		}

		ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
		defer cancel()
		_, err := client.SearchByHash(ctx, testHash(t))

		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("expected context.DeadlineExceeded, got %v", err)
		}
		if errors.Is(err, ErrNoAnswer) {
			t.Fatalf("a request that never got its turn is not a site that did not answer: %v", err)
		}
		if ctx.Err() != nil {
			t.Fatalf("the request must fail before the deadline, not wait for it")
		}
		if len(answered) != 1 {
			t.Fatalf("the site got %d requests, want only the first", len(answered))
		}
	})
}

func stalledBodyRoute(t *testing.T, status string) Route {
	t.Helper()
	transport := &http.Transport{DialContext: func(context.Context, string, string) (net.Conn, error) {
		server, client := net.Pipe()
		go func() {
			defer server.Close()
			if _, err := http.ReadRequest(bufio.NewReader(server)); err != nil {
				return
			}
			_, _ = io.WriteString(server, "HTTP/1.1 "+status+"\r\nContent-Length: 100\r\n\r\n{\"status\":")
			_, _ = io.Copy(io.Discard, server)
		}()
		return client, nil
	}}
	t.Cleanup(transport.CloseIdleConnections)
	return Route{BaseURL: "http://gazelle.example.invalid", Transport: transport}
}

func TestStalledBodyIsNoAnswer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		client := NewClient(testSite(t, "orpheus.network"), "key", NewUnpacedRequestSlots(), stalledBodyRoute(t, "200 OK"))

		_, err := client.SearchByHash(t.Context(), testHash(t))

		if !errors.Is(err, ErrNoAnswer) {
			t.Fatalf("a site that stalls after its headers did not answer, got %v", err)
		}
	})
}

func TestStalledServerErrorKeepsItsStatus(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		client := NewClient(testSite(t, "orpheus.network"), "key", NewUnpacedRequestSlots(), stalledBodyRoute(t, "502 Bad Gateway"))

		_, err := client.SearchByHash(t.Context(), testHash(t))

		serverErr, ok := errors.AsType[*ServerError](err)
		if !ok || serverErr.Status != http.StatusBadGateway {
			t.Fatalf("a site that sent 502 and then stalled returned a server error, got %v", err)
		}
	})
}

func TestDialGuardPanicsOnLiveTracker(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Fatal("expected the dial guard to panic on a non-loopback address")
		}
	}()

	_, _ = sharedTransport.DialContext(t.Context(), "tcp", "192.0.2.1:9")
}

func TestClientClassifiesAccessDenied(t *testing.T) {
	tests := []struct {
		name       string
		status     int
		body       string
		wantDenied bool
		wantText   string
	}{
		{
			name:       "OPS ip ban",
			status:     http.StatusOK,
			body:       `{"status":"failure","error":"Your IP address has been banned."}`,
			wantDenied: true,
			wantText:   "Your IP address has been banned.",
		},
		{
			name:       "OPS wrong key",
			status:     http.StatusOK,
			body:       `{"status":"failure","error":"invalid token","info":{"source":"Orpheus","version":1}}`,
			wantDenied: true,
			wantText:   "invalid token",
		},
		{
			name:       "RED wrong key",
			status:     http.StatusUnauthorized,
			body:       `{"status":"failure","error":"bad credentials"}`,
			wantDenied: true,
			wantText:   "bad credentials",
		},
		{
			name:       "short body with invalid UTF-8",
			status:     http.StatusForbidden,
			body:       "denied \xff",
			wantDenied: true,
			wantText:   "denied",
		},
		{
			name:     "other api failure",
			status:   http.StatusOK,
			body:     `{"status":"failure","error":"Unknown action"}`,
			wantText: "Unknown action",
		},
		{
			name:     "other api failure that says banned",
			status:   http.StatusOK,
			body:     `{"status":"failure","error":"This format is banned."}`,
			wantText: "This format is banned.",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.status)
				_, _ = w.Write([]byte(tt.body))
			}))
			defer server.Close()

			c := fakeSiteClient(t, "redacted.sh", server.URL)
			_, searchErr := c.SearchByFilename(t.Context(), "track")
			_, downloadErr := c.DownloadTorrent(t.Context(), 1, 0)
			for _, err := range []error{searchErr, downloadErr} {
				if err == nil {
					t.Fatal("expected an error")
				}
				if got := errors.Is(err, ErrAccessDenied); got != tt.wantDenied {
					t.Fatalf("errors.Is(err, ErrAccessDenied) = %v, want %v (err: %v)", got, tt.wantDenied, err)
				}
				if !strings.Contains(err.Error(), tt.wantText) {
					t.Fatalf("error %q does not carry the tracker text %q", err, tt.wantText)
				}
				if !utf8.ValidString(err.Error()) {
					t.Fatalf("error %q is not valid UTF-8; Postgres rejects it in the run record", err)
				}
			}
		})
	}
}

func TestSearchByHashKeepsAccessDenied(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"status":"failure","error":"bad parameters"}`))
	}))
	defer server.Close()

	c := fakeSiteClient(t, "redacted.sh", server.URL)
	if _, err := c.SearchByHash(t.Context(), testHash(t)); !errors.Is(err, ErrAccessDenied) {
		t.Fatalf("SearchByHash error = %v, want ErrAccessDenied", err)
	}
}

func testHash(t *testing.T) infohash.Hash {
	t.Helper()
	hash, err := infohash.Parse("2d95e58ed6b0430e79a00d41c506fe3715b43874")
	if err != nil {
		t.Fatal(err)
	}
	return hash
}
