// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"

	"github.com/go-chi/chi/v5"

	"github.com/autobrr/qui/internal/api/ctxkeys"
)

const maxRefusalBytes = 64 << 10

func (c caller) stream(ctx context.Context, op runnable, values pathValues, header http.Header, consume func(http.Header, io.Reader) error) error {
	operation := op.operation()
	path, err := operation.path(values)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	ctx = context.WithValue(ctx, chi.RouteCtxKey, chi.NewRouteContext())
	ctx = context.WithValue(ctx, ctxkeys.NoAudience, true)
	inner, err := http.NewRequestWithContext(ctx, operation.entry.Method, path, http.NoBody)
	if err != nil {
		return err
	}
	inner.Host = c.outer.Host
	inner.RemoteAddr = c.outer.RemoteAddr
	maps.Copy(inner.Header, header)
	if key := c.outer.Header.Get("X-API-Key"); key != "" {
		inner.Header.Set("X-API-Key", key)
	}

	body, sink := io.Pipe()
	answer := &pipedAnswer{header: http.Header{}, head: make(chan struct{}), body: sink}
	served := make(chan struct{})
	go func() {
		defer close(served)
		c.api.ServeHTTP(answer, inner)
		answer.finish()
		_ = sink.Close()
	}()
	defer func() {
		_ = body.Close()
		cancel()
		<-served
	}()

	<-answer.head
	if answer.status < 200 || answer.status > 299 {
		refused := httptest.NewRecorder()
		refused.Code = answer.status
		_, _ = io.Copy(refused.Body, io.LimitReader(body, maxRefusalBytes))
		return refusedError{status: answer.status, err: refusal(refused)}
	}
	return consume(answer.sent, body)
}

type pipedAnswer struct {
	header http.Header
	sent   http.Header
	status int
	head   chan struct{}
	body   *io.PipeWriter
}

func (a *pipedAnswer) Header() http.Header {
	return a.header
}

func (a *pipedAnswer) WriteHeader(status int) {
	if a.status != 0 || (status >= 100 && status < 200) {
		return
	}
	a.status = status
	a.sent = a.header.Clone()
	close(a.head)
}

func (a *pipedAnswer) Write(p []byte) (int, error) {
	a.finish()
	return a.body.Write(p)
}

func (a *pipedAnswer) finish() {
	if a.status == 0 {
		a.WriteHeader(http.StatusOK)
	}
}

type refusedError struct {
	status int
	err    error
}

func (e refusedError) Error() string {
	return e.err.Error()
}

func (e refusedError) Unwrap() error {
	return e.err
}
