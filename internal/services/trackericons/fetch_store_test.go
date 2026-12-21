// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package trackericons

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/activity"
)

type recordingPublisher struct {
	mu     sync.Mutex
	events []activity.Event
}

func (p *recordingPublisher) Publish(ev activity.Event) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.events = append(p.events, ev)
}

func (p *recordingPublisher) kinds() []activity.Kind {
	p.mu.Lock()
	defer p.mu.Unlock()
	kinds := make([]activity.Kind, 0, len(p.events))
	for _, ev := range p.events {
		kinds = append(kinds, ev.Kind)
	}
	return kinds
}

func statusResponse(req *http.Request, status int, contentType string, body []byte) *http.Response {
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": []string{contentType}},
		Body:       io.NopCloser(bytes.NewReader(body)),
		Request:    req,
	}
}

func isIconRequest(req *http.Request) bool {
	return req.Header.Get("Accept") == "image/*"
}

func TestService_FetchAndStoreIcon_StoresIconLinkedFromPage(t *testing.T) {
	t.Parallel()

	svc, err := NewService(t.TempDir(), "qui-test")
	require.NoError(t, err)
	publisher := &recordingPublisher{}
	svc.SetActivityPublisher(publisher)

	icon := testPNG(t)
	page := []byte(`<html><head><link rel="icon" href="/brand/logo.png"></head></html>`)
	svc.client.Transport = roundTripFunc(func(req *http.Request) (*http.Response, error) {
		switch {
		case !isIconRequest(req):
			return statusResponse(req, http.StatusOK, "text/html", page), nil
		case req.URL.Path == "/brand/logo.png":
			return statusResponse(req, http.StatusOK, "image/png", icon), nil
		default:
			return statusResponse(req, http.StatusNotFound, "text/plain", nil), nil
		}
	})

	host := "linked.example.org"
	require.NoError(t, svc.fetchAndStoreIcon(t.Context(), host, ""))

	_, err = os.Stat(svc.iconPath(host))
	require.NoError(t, err)
	require.Equal(t, []activity.Kind{activity.KindTrackerIcons}, publisher.kinds())
}

func TestService_FetchAndStoreIcon_ReportsLastUsefulFetchError(t *testing.T) {
	t.Parallel()

	notFound := func(req *http.Request) (*http.Response, error) {
		return statusResponse(req, http.StatusNotFound, "text/plain", nil), nil
	}

	tests := []struct {
		name          string
		iconResponse  func(call int32, req *http.Request) (*http.Response, error)
		wantMessage   string
		wantDeadlined bool
	}{
		{
			name: "every icon is missing",
			iconResponse: func(_ int32, req *http.Request) (*http.Response, error) {
				return notFound(req)
			},
			wantMessage: "unexpected status 404",
		},
		{
			name: "timeouts after a missing icon keep the missing icon error",
			iconResponse: func(call int32, req *http.Request) (*http.Response, error) {
				if call == 1 {
					return notFound(req)
				}
				return nil, context.DeadlineExceeded
			},
			wantMessage: "unexpected status 404",
		},
		{
			name: "every icon times out",
			iconResponse: func(_ int32, _ *http.Request) (*http.Response, error) {
				return nil, context.DeadlineExceeded
			},
			wantMessage:   context.DeadlineExceeded.Error(),
			wantDeadlined: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			svc, err := NewService(t.TempDir(), "qui-test")
			require.NoError(t, err)

			var iconCalls atomic.Int32
			svc.client.Transport = roundTripFunc(func(req *http.Request) (*http.Response, error) {
				if !isIconRequest(req) {
					return notFound(req)
				}
				return tt.iconResponse(iconCalls.Add(1), req)
			})

			err = svc.fetchAndStoreIcon(t.Context(), "missing.example.org", "")
			require.ErrorIs(t, err, ErrIconNotFound)
			require.Greater(t, iconCalls.Load(), int32(1))
			require.True(t, strings.HasSuffix(err.Error(), tt.wantMessage), err.Error())
			require.Equal(t, tt.wantDeadlined, errors.Is(err, context.DeadlineExceeded))
		})
	}
}
