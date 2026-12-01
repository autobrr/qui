// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/iotest"
	"testing/synctest"
	"time"

	"github.com/autobrr/qui/internal/testutil"
)

type gazelleAnswer struct {
	status     int
	retryAfter string
	body       string
	release    chan struct{}
}

type fakeGazelleSite struct {
	t       *testing.T
	start   time.Time
	mu      sync.Mutex
	answers []gazelleAnswer
	sent    []time.Duration
}

func newFakeGazelleSite(t *testing.T, answers ...gazelleAnswer) *fakeGazelleSite {
	return &fakeGazelleSite{t: t, start: time.Now(), answers: answers}
}

func (f *fakeGazelleSite) client(host string, slots *RequestSlots) *Client {
	return NewClient(testSite(f.t, host), "key", slots, Route{BaseURL: "http://gazelle.example.invalid", Transport: testutil.ServeInProcess(f)})
}

func (f *fakeGazelleSite) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.sent = append(f.sent, time.Since(f.start))
	answer := gazelleAnswer{}
	if len(f.answers) > 0 {
		answer, f.answers = f.answers[0], f.answers[1:]
	}
	f.mu.Unlock()
	if answer.release != nil {
		<-answer.release
	}
	if answer.retryAfter != "" {
		w.Header().Set("Retry-After", answer.retryAfter)
	}
	if answer.status != 0 {
		w.WriteHeader(answer.status)
	}
	switch {
	case answer.body != "":
		_, _ = w.Write([]byte(answer.body))
	case r.URL.Query().Get("action") == "download":
		_, _ = w.Write([]byte("d4:infod4:name1:aee"))
	default:
		_, _ = w.Write([]byte(`{"status":"success","response":{"results":[]}}`))
	}
}

func (f *fakeGazelleSite) sentAt() []time.Duration {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.sent)
}

func refused(retryAfter, body string) gazelleAnswer {
	return gazelleAnswer{status: http.StatusTooManyRequests, retryAfter: retryAfter, body: body}
}

func requireRateLimited(t *testing.T, err error, site string, until time.Time) {
	t.Helper()
	limited, ok := errors.AsType[*RateLimitedError](err)
	if !ok {
		t.Fatalf("expected a rate-limited error, got %v", err)
	}
	if limited.Site != site || !limited.Until.Equal(until) {
		t.Fatalf("rate-limited error names %q until %s, want %q until %s", limited.Site, limited.Until, site, until)
	}
}

func TestOrpheusLetsThirteenRequestsThroughAMinute(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		site := newFakeGazelleSite(t)
		client := site.client("orpheus.network", NewRequestSlots())

		for range 14 {
			if err := client.CheckKey(t.Context()); err != nil {
				t.Fatalf("CheckKey: %v", err)
			}
		}

		sent := site.sentAt()
		inFirstMinute := slices.IndexFunc(sent, func(at time.Duration) bool { return at >= time.Minute })
		if inFirstMinute != 13 {
			t.Fatalf("the site got %d requests in the first minute, want 13: %v", inFirstMinute, sent)
		}
		gap := sent[1] - sent[0]
		for i := 1; i < len(sent); i++ {
			if sent[i]-sent[i-1] != gap {
				t.Fatalf("requests are not evenly spaced: %v", sent)
			}
		}
		if gap < 4600*time.Millisecond || gap > 4620*time.Millisecond {
			t.Fatalf("the gap is %s, want about 4.6 seconds", gap)
		}
	})
}

func TestRefusalStartsACooldownOfTheLengthTheSiteGives(t *testing.T) {
	const rateLimitBody = `{"status":"failure","error":"Rate limit exceeded","info":{"source":"Orpheus","ttl":%s}}`
	tests := []struct {
		name   string
		answer func(now time.Time) gazelleAnswer
		want   time.Duration
	}{
		{name: "429 with Retry-After in seconds", answer: func(time.Time) gazelleAnswer { return refused("30", "") }, want: 30 * time.Second},
		{name: "429 with Retry-After as an HTTP date", answer: func(now time.Time) gazelleAnswer {
			return refused(now.Add(45*time.Second).UTC().Format(http.TimeFormat), "")
		}, want: 45 * time.Second},
		{name: "429 with only info.ttl", answer: func(time.Time) gazelleAnswer { return refused("", fmt.Sprintf(rateLimitBody, "42")) }, want: 42 * time.Second},
		{name: "429 with ttl as a string", answer: func(time.Time) gazelleAnswer { return refused("", fmt.Sprintf(rateLimitBody, `"12"`)) }, want: 12 * time.Second},
		{name: "429 with neither", answer: func(time.Time) gazelleAnswer { return refused("", "") }, want: time.Minute},
		{name: "200 whose JSON error is Rate limit exceeded", answer: func(time.Time) gazelleAnswer {
			return gazelleAnswer{status: http.StatusOK, body: fmt.Sprintf(rateLimitBody, "17")}
		}, want: 17 * time.Second},
		{name: "403 whose JSON error is Rate limit exceeded", answer: func(time.Time) gazelleAnswer {
			return gazelleAnswer{status: http.StatusForbidden, body: fmt.Sprintf(rateLimitBody, "17")}
		}, want: 17 * time.Second},
		{name: "401 whose JSON error is Rate limit exceeded", answer: func(time.Time) gazelleAnswer {
			return gazelleAnswer{status: http.StatusUnauthorized, body: fmt.Sprintf(rateLimitBody, "17")}
		}, want: 17 * time.Second},
		{name: "zero Retry-After falls through to ttl", answer: func(time.Time) gazelleAnswer { return refused("0", fmt.Sprintf(rateLimitBody, "20")) }, want: 20 * time.Second},
		{name: "negative Retry-After falls through to ttl", answer: func(time.Time) gazelleAnswer { return refused("-5", fmt.Sprintf(rateLimitBody, "20")) }, want: 20 * time.Second},
		{name: "Retry-After past the longest duration falls through to ttl", answer: func(time.Time) gazelleAnswer {
			return refused("9223372037", fmt.Sprintf(rateLimitBody, "20"))
		}, want: 20 * time.Second},
		{name: "Retry-After date of now falls through to ttl", answer: func(now time.Time) gazelleAnswer {
			return refused(now.UTC().Format(http.TimeFormat), fmt.Sprintf(rateLimitBody, "20"))
		}, want: 20 * time.Second},
		{name: "past Retry-After date falls through to ttl", answer: func(now time.Time) gazelleAnswer {
			return refused(now.Add(-time.Minute).UTC().Format(http.TimeFormat), fmt.Sprintf(rateLimitBody, "20"))
		}, want: 20 * time.Second},
		{name: "unreadable Retry-After falls through to ttl", answer: func(time.Time) gazelleAnswer { return refused("soon", fmt.Sprintf(rateLimitBody, "20")) }, want: 20 * time.Second},
		{name: "unreadable Retry-After and zero ttl fall through to 1 minute", answer: func(time.Time) gazelleAnswer { return refused("soon", fmt.Sprintf(rateLimitBody, "0")) }, want: time.Minute},
		{name: "unreadable ttl falls through to 1 minute", answer: func(time.Time) gazelleAnswer { return refused("", fmt.Sprintf(rateLimitBody, `"later"`)) }, want: time.Minute},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				site := newFakeGazelleSite(t, tt.answer(start))
				client := site.client("orpheus.network", NewUnpacedRequestSlots())

				_, err := client.SearchByHash(t.Context(), testHash(t))
				requireRateLimited(t, err, "Orpheus", start.Add(tt.want))

				if _, err := client.SearchByHash(t.Context(), testHash(t)); err != nil {
					t.Fatalf("the search after the cooldown: %v", err)
				}
				if sent := site.sentAt(); !slices.Equal(sent, []time.Duration{0, tt.want}) {
					t.Fatalf("the site got requests at %v, want 0 and %s", sent, tt.want)
				}
			})
		})
	}
}

func TestRefusalWhoseBodyEndsEarlyStillStartsACooldown(t *testing.T) {
	tests := []struct {
		name       string
		retryAfter string
		want       time.Duration
	}{
		{name: "with Retry-After", retryAfter: "30", want: 30 * time.Second},
		{name: "without Retry-After", want: time.Minute},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				var sent []time.Duration
				transport := testutil.RoundTripFunc(func(r *http.Request) (*http.Response, error) {
					sent = append(sent, time.Since(start))
					if len(sent) > 1 {
						return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`{"status":"success","response":{"results":[]}}`)), Request: r}, nil
					}
					header := http.Header{}
					if tt.retryAfter != "" {
						header.Set("Retry-After", tt.retryAfter)
					}
					body := io.MultiReader(strings.NewReader(`{"status":"failure","error":"Rate li`), iotest.ErrReader(io.ErrUnexpectedEOF))
					return &http.Response{StatusCode: http.StatusTooManyRequests, Header: header, Body: io.NopCloser(body), Request: r}, nil
				})
				client := NewClient(testSite(t, "orpheus.network"), "key", NewUnpacedRequestSlots(), Route{BaseURL: "http://gazelle.example.invalid", Transport: transport})

				_, err := client.SearchByHash(t.Context(), testHash(t))
				requireRateLimited(t, err, "Orpheus", start.Add(tt.want))

				if _, err := client.SearchByHash(t.Context(), testHash(t)); err != nil {
					t.Fatalf("the search after the cooldown: %v", err)
				}
				if !slices.Equal(sent, []time.Duration{0, tt.want}) {
					t.Fatalf("the site got requests at %v, want 0 and %s", sent, tt.want)
				}
			})
		})
	}
}

func TestLaterRefusalExtendsACooldownButNeverShortensIt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		first, second, third := make(chan struct{}), make(chan struct{}), make(chan struct{})
		site := newFakeGazelleSite(t,
			gazelleAnswer{status: http.StatusTooManyRequests, retryAfter: "30", release: first},
			gazelleAnswer{status: http.StatusTooManyRequests, retryAfter: "5", release: second},
			gazelleAnswer{status: http.StatusTooManyRequests, retryAfter: "90", release: third},
		)
		client := site.client("redacted.sh", NewUnpacedRequestSlots())
		errs := make(chan error, 3)
		for range 3 {
			go func() { errs <- client.CheckKey(t.Context()) }()
		}
		synctest.Wait()

		close(first)
		requireRateLimited(t, <-errs, "Redacted", start.Add(30*time.Second))
		close(second)
		requireRateLimited(t, <-errs, "Redacted", start.Add(30*time.Second))
		close(third)
		requireRateLimited(t, <-errs, "Redacted", start.Add(90*time.Second))
	})
}

func TestDuringACooldownNoRequestThatMayNotWaitIsSent(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		site := newFakeGazelleSite(t, refused("30", ""))
		client := site.client("orpheus.network", NewRequestSlots())
		until := start.Add(30 * time.Second)
		requireRateLimited(t, client.CheckKey(t.Context()), "Orpheus", until)

		searchCtx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
		defer cancel()
		_, hashErr := client.SearchByHash(searchCtx, testHash(t))
		_, nameErr := client.SearchByFilename(searchCtx, "track")
		_, downloadErr := client.DownloadTorrent(t.Context(), 1, 0)
		_, shortWaitErr := client.DownloadTorrent(t.Context(), 1, 29*time.Second)
		keyErr := client.CheckKey(t.Context())

		for _, err := range []error{hashErr, nameErr, downloadErr, shortWaitErr, keyErr} {
			requireRateLimited(t, err, "Orpheus", until)
		}
		if waited := time.Since(start); waited != 0 {
			t.Fatalf("callers that may not wait out the cooldown waited %s", waited)
		}
		if sent := site.sentAt(); len(sent) != 1 {
			t.Fatalf("the site got %d requests during the cooldown, want none after the refusal", len(sent)-1)
		}
	})
}

func TestDownloadThatMayWaitAsLongAsTheCooldownWaitsItOut(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		site := newFakeGazelleSite(t, refused("30", ""))
		client := site.client("orpheus.network", NewRequestSlots())
		requireRateLimited(t, client.CheckKey(t.Context()), "Orpheus", start.Add(30*time.Second))

		if _, err := client.DownloadTorrent(t.Context(), 1, 30*time.Second); err != nil {
			t.Fatalf("the download that may wait out the whole cooldown: %v", err)
		}
		if sent := site.sentAt(); !slices.Equal(sent, []time.Duration{0, 30 * time.Second}) {
			t.Fatalf("the site got requests at %v, want the refused one and the download when the cooldown ended", sent)
		}
	})
}

func TestRequestWaitingAtThePaceSendsNothingUntilTheCooldownEnds(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		release := make(chan struct{})
		site := newFakeGazelleSite(t, gazelleAnswer{status: http.StatusTooManyRequests, retryAfter: "30", release: release})
		client := site.client("orpheus.network", NewRequestSlots())

		refusedErr := make(chan error, 1)
		go func() { refusedErr <- client.CheckKey(t.Context()) }()
		synctest.Wait()
		searchErr := make(chan error, 1)
		go func() {
			_, err := client.SearchByHash(t.Context(), testHash(t))
			searchErr <- err
		}()
		keyErr := make(chan error, 1)
		go func() { keyErr <- client.CheckKey(t.Context()) }()
		synctest.Wait()

		close(release)
		requireRateLimited(t, <-refusedErr, "Orpheus", start.Add(30*time.Second))
		requireRateLimited(t, <-keyErr, "Orpheus", start.Add(30*time.Second))
		if err := <-searchErr; err != nil {
			t.Fatalf("the waiting search: %v", err)
		}
		if sent := site.sentAt(); !slices.Equal(sent, []time.Duration{0, 30 * time.Second}) {
			t.Fatalf("the site got requests at %v, want the refused one and the search when the cooldown ended", sent)
		}
	})
}

func TestCallerThatMayNotWaitGoesWhenTheCooldownEndsBeforeItsTurn(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		release := make(chan struct{})
		site := newFakeGazelleSite(t, gazelleAnswer{status: http.StatusTooManyRequests, retryAfter: "5", release: release})
		client := site.client("orpheus.network", NewRequestSlots())

		refusedErr := make(chan error, 1)
		go func() { refusedErr <- client.CheckKey(t.Context()) }()
		synctest.Wait()
		searchErr := make(chan error, 1)
		go func() {
			_, err := client.SearchByHash(t.Context(), testHash(t))
			searchErr <- err
		}()
		synctest.Wait()
		downloadErr := make(chan error, 1)
		go func() {
			_, err := client.DownloadTorrent(t.Context(), 1, 0)
			downloadErr <- err
		}()
		synctest.Wait()

		close(release)
		requireRateLimited(t, <-refusedErr, "Orpheus", time.Now().Add(5*time.Second))
		if err := <-searchErr; err != nil {
			t.Fatalf("the waiting search: %v", err)
		}
		if err := <-downloadErr; err != nil {
			t.Fatalf("the download whose turn came after the cooldown: %v", err)
		}
		gap := 4615384616 * time.Nanosecond
		if sent := site.sentAt(); !slices.Equal(sent, []time.Duration{0, 5 * time.Second, 5*time.Second + gap}) {
			t.Fatalf("the site got requests at %v", sent)
		}
	})
}

func TestCooldownThatEndsBeforeTheDeadlineIsWaitedOut(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		site := newFakeGazelleSite(t, refused("20", ""))
		client := site.client("redacted.sh", NewRequestSlots())
		requireRateLimited(t, client.CheckKey(t.Context()), "Redacted", time.Now().Add(20*time.Second))

		ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
		defer cancel()
		if _, err := client.SearchByHash(ctx, testHash(t)); err != nil {
			t.Fatalf("SearchByHash: %v", err)
		}
		if _, err := client.SearchByFilename(ctx, "track"); err != nil {
			t.Fatalf("SearchByFilename: %v", err)
		}
		if _, err := client.DownloadTorrent(t.Context(), 1, time.Minute); err != nil {
			t.Fatalf("DownloadTorrent: %v", err)
		}

		want := []time.Duration{0, 20 * time.Second, 21 * time.Second, 22 * time.Second}
		if sent := site.sentAt(); !slices.Equal(sent, want) {
			t.Fatalf("the site got requests at %v, want %v", sent, want)
		}
	})
}

func TestFindMatchStopsAtTheFirstRefusal(t *testing.T) {
	tests := []struct {
		name         string
		torrentBytes []byte
	}{
		{name: "hash lookup", torrentBytes: legacyFlagTorrent(t)},
		{name: "file-name search", torrentBytes: nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				site := newFakeGazelleSite(t, refused("30", ""))
				client := site.client("redacted.sh", NewUnpacedRequestSlots())
				ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
				defer cancel()

				match, err := FindMatch(ctx, client, tt.torrentBytes, map[string]int64{"Album/01 - First.flac": 100, "Album/02 - Second.flac": 200}, 300)

				if match != nil {
					t.Fatalf("expected no match, got %+v", match)
				}
				requireRateLimited(t, err, "Redacted", start.Add(30*time.Second))
				if sent := site.sentAt(); len(sent) != 1 {
					t.Fatalf("the site got %d requests, want only the refused one", len(sent))
				}
			})
		})
	}
}
