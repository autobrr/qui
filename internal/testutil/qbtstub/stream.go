// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbtstub

import (
	"context"
	"io"
	"net/http"
	"time"

	"github.com/autobrr/qui/internal/testutil"
)

func ServeQuietStream(client *http.Client, firstUpdate string) func() {
	fallback := client.Transport
	stop := make(chan struct{})
	client.Transport = testutil.RoundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/api/v2/sync/events" {
			return fallback.RoundTrip(r)
		}
		reader, writer := io.Pipe()
		context.AfterFunc(r.Context(), func() { _ = writer.CloseWithError(r.Context().Err()) })
		go func() {
			defer writer.Close()
			frame := "event: maindata\nid: 1\ndata: " + firstUpdate + "\n\n"
			for {
				if _, err := io.WriteString(writer, frame); err != nil {
					return
				}
				select {
				case <-stop:
					return
				case <-r.Context().Done():
					return
				case <-time.After(15 * time.Second):
					frame = ": keepalive\n\n"
				}
			}
		}()
		return &http.Response{Header: http.Header{"Content-Type": {"text/event-stream"}}, StatusCode: http.StatusOK, Body: reader}, nil
	})
	return func() { close(stop) }
}
