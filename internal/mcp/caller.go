// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/autobrr/qui/internal/api/ctxkeys"
)

type caller struct {
	api   http.Handler
	outer *http.Request
}

type request struct {
	path  pathValues
	query url.Values
	body  []byte
}

func (c caller) run(ctx context.Context, op runnable, req request, out any) error {
	answer, err := c.send(ctx, op, req)
	if err != nil {
		return err
	}
	operation := op.operation()
	if err := json.Unmarshal(answer.Body.Bytes(), out); err != nil {
		return fmt.Errorf("qui answered %s with JSON that this tool cannot read: %w", operation.key(), err)
	}
	return nil
}

func (c caller) send(ctx context.Context, op runnable, req request) (*httptest.ResponseRecorder, error) {
	operation := op.operation()
	path, err := operation.path(req.path)
	if err != nil {
		return nil, err
	}
	if len(req.query) > 0 {
		path += "?" + req.query.Encode()
	}
	var body io.Reader = http.NoBody
	if len(req.body) > 0 {
		body = bytes.NewReader(req.body)
	}
	ctx = context.WithValue(ctx, chi.RouteCtxKey, chi.NewRouteContext())
	ctx = context.WithValue(ctx, ctxkeys.NoAudience, true)
	inner, err := http.NewRequestWithContext(ctx, operation.entry.Method, path, body)
	if err != nil {
		return nil, err
	}
	inner.Host = c.outer.Host
	inner.RemoteAddr = c.outer.RemoteAddr
	inner.Header.Set("Accept", "application/json")
	if len(req.body) > 0 {
		inner.Header.Set("Content-Type", "application/json")
	}
	if key := c.outer.Header.Get("X-API-Key"); key != "" {
		inner.Header.Set("X-API-Key", key)
	}

	answer := httptest.NewRecorder()
	c.api.ServeHTTP(answer, inner)
	if answer.Code < 200 || answer.Code > 299 {
		return nil, refusal(answer)
	}
	return answer, nil
}

type errorBody struct {
	Error string `json:"error"`
}

func refusal(answer *httptest.ResponseRecorder) error {
	message := strings.TrimSpace(answer.Body.String())
	var body errorBody
	if json.Unmarshal(answer.Body.Bytes(), &body) == nil && body.Error != "" {
		message = body.Error
	}
	return fmt.Errorf("qui answered %d %s: %s", answer.Code, http.StatusText(answer.Code), message)
}
