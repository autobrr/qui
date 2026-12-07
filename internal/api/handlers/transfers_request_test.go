// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestATransferRequestWithTheCategoryOfTheSourceAndACategoryGets400(t *testing.T) {
	h := NewTransfersHandler(nil, nil, nil)
	body := `{"sourceInstanceId":1,"hash":"aa","targetInstanceId":2,"category":"tv","categoryFromSource":true}`
	for name, route := range map[string]http.HandlerFunc{"start": h.Start, "summary": h.Summary} {
		t.Run(name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			route(rec, httptest.NewRequest(http.MethodPost, "/api/transfers", strings.NewReader(body)))

			require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
			var res ErrorResponse
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &res))
			require.Equal(t, "categoryFromSource and category cannot both be set", res.Error)
		})
	}
}
