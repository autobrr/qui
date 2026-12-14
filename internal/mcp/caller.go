// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"io"
	"maps"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/autobrr/qui/internal/api/ctxkeys"
)

type caller struct {
	api      http.Handler
	outer    *http.Request
	settings Settings
	hidden   standIns
}

type request struct {
	path  pathValues
	query url.Values
	body  []byte
	form  url.Values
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
	body, contentType, err := req.encodeBody()
	if err != nil {
		return nil, err
	}
	ctx = context.WithValue(ctx, chi.RouteCtxKey, chi.NewRouteContext())
	ctx = context.WithValue(ctx, ctxkeys.NoAudience, true)
	ctx = context.WithValue(ctx, ctxkeys.LinkMark, c.hidden.unmarkedLink)
	inner, err := http.NewRequestWithContext(ctx, operation.entry.Method, path, body)
	if err != nil {
		return nil, err
	}
	inner.Host = c.outer.Host
	inner.RemoteAddr = c.outer.RemoteAddr
	inner.Header.Set("Accept", "application/json")
	if contentType != "" {
		inner.Header.Set("Content-Type", contentType)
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

func (req request) encodeBody() (io.Reader, string, error) {
	switch {
	case req.form != nil:
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		for _, name := range slices.Sorted(maps.Keys(req.form)) {
			for _, value := range req.form[name] {
				if err := form.WriteField(name, value); err != nil {
					return nil, "", err
				}
			}
		}
		if err := form.Close(); err != nil {
			return nil, "", err
		}
		return &body, form.FormDataContentType(), nil
	case len(req.body) > 0:
		return bytes.NewReader(req.body), "application/json", nil
	default:
		return http.NoBody, "", nil
	}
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
