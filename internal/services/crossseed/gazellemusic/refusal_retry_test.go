// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"context"
	"net/http"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"github.com/autobrr/qui/pkg/infohash"
)

type clientRequest func(context.Context, *Client) error

func hashLookupOf(hash infohash.Hash) clientRequest {
	return func(ctx context.Context, c *Client) error {
		_, err := c.SearchByHash(ctx, hash)
		return err
	}
}

func filenameSearch(ctx context.Context, c *Client) error {
	_, err := c.SearchByFilename(ctx, "track")
	return err
}

func downloadWaiting(wait time.Duration) clientRequest {
	return func(ctx context.Context, c *Client) error {
		_, err := c.DownloadTorrent(ctx, 1, wait)
		return err
	}
}

func TestRefusedRequestRetriesOnceWhenItsCallerMayWaitOutTheCooldown(t *testing.T) {
	hashLookup := hashLookupOf(testHash(t))
	details := func(ctx context.Context, c *Client) error {
		_, err := c.GetTorrentDetails(ctx, 1)
		return err
	}
	keyCheck := func(ctx context.Context, c *Client) error { return c.CheckKey(ctx) }
	const searchLimit = 45 * time.Second
	detailsAnswer := gazelleAnswer{body: `{"status":"success","response":{"group":{"id":1,"name":"A"},"torrent":{"id":1,"size":10,"fileList":"01.flac{{{10}}}"}}}`}
	tests := []struct {
		name        string
		request     clientRequest
		deadline    time.Duration
		answers     []gazelleAnswer
		wantSent    []time.Duration
		wantLimited time.Duration
	}{
		{name: "hash lookup of a background search", request: hashLookup, deadline: searchLimit,
			answers: []gazelleAnswer{refused("9", "")}, wantSent: []time.Duration{0, 9 * time.Second}},
		{name: "filename search of a background search", request: filenameSearch, deadline: searchLimit,
			answers: []gazelleAnswer{refused("9", "")}, wantSent: []time.Duration{0, 9 * time.Second}},
		{name: "torrent details of a background search", request: details, deadline: searchLimit,
			answers: []gazelleAnswer{refused("9", ""), detailsAnswer}, wantSent: []time.Duration{0, 9 * time.Second}},
		{name: "background download", request: downloadWaiting(time.Minute),
			answers: []gazelleAnswer{refused("60", "")}, wantSent: []time.Duration{0, time.Minute}},
		{name: "background search whose cooldown outlasts its deadline", request: hashLookup, deadline: searchLimit,
			answers: []gazelleAnswer{refused("45", "")}, wantSent: []time.Duration{0}, wantLimited: 45 * time.Second},
		{name: "background download whose cooldown outlasts its wait", request: downloadWaiting(time.Minute),
			answers: []gazelleAnswer{refused("61", "")}, wantSent: []time.Duration{0}, wantLimited: 61 * time.Second},
		{name: "background search refused again on its retry", request: hashLookup, deadline: searchLimit,
			answers:  []gazelleAnswer{refused("9", ""), refused("5", "")},
			wantSent: []time.Duration{0, 9 * time.Second}, wantLimited: 14 * time.Second},
		{name: "background download refused again on its retry", request: downloadWaiting(time.Minute),
			answers:  []gazelleAnswer{refused("9", ""), refused("5", "")},
			wantSent: []time.Duration{0, 9 * time.Second}, wantLimited: 14 * time.Second},
		{name: "Add in the search dialog", request: downloadWaiting(0),
			answers: []gazelleAnswer{refused("9", "")}, wantSent: []time.Duration{0}, wantLimited: 9 * time.Second},
		{name: "API key check", request: keyCheck,
			answers: []gazelleAnswer{refused("9", "")}, wantSent: []time.Duration{0}, wantLimited: 9 * time.Second},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				site := newFakeGazelleSite(t, tt.answers...)
				client := site.client("orpheus.network", NewUnpacedRequestSlots())
				ctx := t.Context()
				if tt.deadline > 0 {
					var cancel context.CancelFunc
					ctx, cancel = context.WithTimeout(ctx, tt.deadline)
					defer cancel()
				}

				err := tt.request(ctx, client)

				if tt.wantLimited > 0 {
					requireRateLimited(t, err, "Orpheus", start.Add(tt.wantLimited))
				} else if err != nil {
					t.Fatalf("the request that may wait out the cooldown: %v", err)
				}
				lastSent := tt.wantSent[len(tt.wantSent)-1]
				if waited := time.Since(start); waited != lastSent {
					t.Fatalf("the request returned after %s, want %s: no wait after its last refusal", waited, lastSent)
				}
				if sent := site.sentAt(); !slices.Equal(sent, tt.wantSent) {
					t.Fatalf("the site got requests at %v, want %v", sent, tt.wantSent)
				}
			})
		})
	}
}

func TestRefusedLookupWhoseRetryTurnComesAfterItsDeadlineStaysRateLimited(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		site := newFakeGazelleSite(t, refused("3", ""))
		client := site.client("orpheus.network", NewRequestSlots())
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		defer cancel()

		err := filenameSearch(ctx, client)

		requireRateLimited(t, err, "Orpheus", start.Add(3*time.Second))
		if waited := time.Since(start); waited != 0 {
			t.Fatalf("the lookup whose next turn comes after its deadline waited %s, want no wait", waited)
		}
		if sent := site.sentAt(); len(sent) != 1 {
			t.Fatalf("the site got %d requests, want only the refused one", len(sent))
		}
	})
}

func TestRefusedLookupWhoseRetryMissesItsDeadlineNamesTheCooldownAsItStandsThen(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		releaseLookup, releaseKeyCheck := make(chan struct{}), make(chan struct{})
		site := newFakeGazelleSite(t,
			gazelleAnswer{status: http.StatusTooManyRequests, retryAfter: "6", release: releaseLookup},
			gazelleAnswer{status: http.StatusTooManyRequests, retryAfter: "9", release: releaseKeyCheck},
		)
		client := site.client("orpheus.network", NewRequestSlots())
		lookupCtx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
		defer cancel()
		lookupErr := make(chan error, 1)
		go func() { lookupErr <- hashLookupOf(testHash(t))(lookupCtx, client) }()
		synctest.Wait()
		keyCheckErr := make(chan error, 1)
		go func() { keyCheckErr <- client.CheckKey(t.Context()) }()
		time.Sleep(afterOrpheusLookup)
		synctest.Wait()
		searchErr := make(chan error, 1)
		go func() { searchErr <- filenameSearch(t.Context(), client) }()
		synctest.Wait()

		close(releaseLookup)
		synctest.Wait()
		close(releaseKeyCheck)

		requireRateLimited(t, <-keyCheckErr, "Orpheus", start.Add(11*time.Second))
		requireRateLimited(t, <-lookupErr, "Orpheus", start.Add(11*time.Second))
		if err := <-searchErr; err != nil {
			t.Fatalf("the filename search that waits out the cooldown: %v", err)
		}
		want := []time.Duration{0, afterOrpheusLookup, 11 * time.Second}
		if sent := site.sentAt(); !slices.Equal(sent, want) {
			t.Fatalf("the site got requests at %v, want %v", sent, want)
		}
	})
}
