// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"encoding/json/v2"
	"fmt"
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

func (c caller) run(op Operation, values pathValues, query url.Values, out any) error {
	path, err := op.path(values)
	if err != nil {
		return err
	}
	if len(query) > 0 {
		path += "?" + query.Encode()
	}
	ctx := context.WithValue(c.outer.Context(), chi.RouteCtxKey, chi.NewRouteContext())
	ctx = context.WithValue(ctx, ctxkeys.NoAudience, true)
	inner, err := http.NewRequestWithContext(ctx, op.method, path, http.NoBody)
	if err != nil {
		return err
	}
	inner.Host = c.outer.Host
	inner.RemoteAddr = c.outer.RemoteAddr
	inner.Header.Set("Accept", "application/json")
	if key := c.outer.Header.Get("X-API-Key"); key != "" {
		inner.Header.Set("X-API-Key", key)
	}

	answer := httptest.NewRecorder()
	c.api.ServeHTTP(answer, inner)
	if answer.Code < 200 || answer.Code > 299 {
		return refusal(answer)
	}
	if err := json.Unmarshal(answer.Body.Bytes(), out); err != nil {
		return fmt.Errorf("qui answered %s %s with JSON that this tool cannot read: %w", op.method, op.route, err)
	}
	return nil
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
