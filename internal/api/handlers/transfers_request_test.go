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

	"github.com/autobrr/qui/internal/services/transfer"
)

func TestATransferRequestWithAPartFromTheSourceAndAValueGets400(t *testing.T) {
	h := NewTransfersHandler(nil, nil, nil, nil)
	for _, tc := range []struct {
		name, body, want string
	}{
		{"category", `{"sourceInstanceId":1,"hash":"aa","targetInstanceId":2,"category":"tv","categoryFromSource":true}`,
			"categoryFromSource and category cannot both be set"},
		{"save path", `{"sourceInstanceId":1,"hash":"aa","targetInstanceId":2,"savePath":"/data","savePathFromSource":true}`,
			"savePathFromSource and savePath cannot both be set"},
	} {
		for name, route := range map[string]http.HandlerFunc{"start": h.Start, "summary": h.Summary} {
			t.Run(tc.name+" on "+name, func(t *testing.T) {
				rec := httptest.NewRecorder()
				route(rec, httptest.NewRequest(http.MethodPost, "/api/transfers", strings.NewReader(tc.body)))

				require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
				var res ErrorResponse
				require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &res))
				require.Equal(t, tc.want, res.Error)
			})
		}
	}
}

func TestTheSummaryNamesTheFilesAlreadyOnTheTargetFromAnEarlierTransfer(t *testing.T) {
	body, err := json.Marshal(summaryResponse(&transfer.Summary{Way: transfer.WayLocal, Linked: 2}))
	require.NoError(t, err)

	var got struct {
		LinkedFiles int `json:"linkedFiles"`
	}
	require.NoError(t, json.Unmarshal(body, &got))
	require.Equal(t, 2, got.LinkedFiles)
}
