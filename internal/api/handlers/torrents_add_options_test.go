// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bytes"
	"context"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"
)

func TestAddTorrentHandler_FormFieldsBecomeAddOptions(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		fields map[string]string
		want   map[string]string
	}{
		{name: "no option sent", want: map[string]string{}},
		{
			name: "every option sent",
			fields: map[string]string{
				"category": "tv", "tags": "hdr,web", "paused": "true", "skip_checking": "true",
				"sequentialDownload": "true", "firstLastPiecePrio": "true", "upLimit": "10", "dlLimit": "20",
				"ratioLimit": "1.5", "seedingTimeLimit": "60", "contentLayout": "Subfolder", "rename": "Example",
				"savepath": "/data/tv", "useDownloadPath": "true", "downloadPath": "/data/incomplete", "autoTMM": "false",
			},
			want: map[string]string{
				"category": "tv", "tags": "hdr,web", "paused": "true", "stopped": "true", "skip_checking": "true",
				"sequentialDownload": "true", "firstLastPiecePrio": "true", "upLimit": "10240", "dlLimit": "20480",
				"ratioLimit": "1.5", "seedingTimeLimit": "60", "contentLayout": "Subfolder", "rename": "Example",
				"savepath": "/data/tv", "useDownloadPath": "true", "downloadPath": "/data/incomplete", "autoTMM": "false",
			},
		},
		{
			name:   "automatic management drops the paths",
			fields: map[string]string{"savepath": "/data/tv", "useDownloadPath": "true", "downloadPath": "/data/incomplete", "autoTMM": "true"},
			want:   map[string]string{"autoTMM": "true"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			body := &bytes.Buffer{}
			writer := multipart.NewWriter(body)
			require.NoError(t, writer.WriteField("urls", "https://example.invalid/a.torrent"))
			for field, value := range tt.fields {
				require.NoError(t, writer.WriteField(field, value))
			}
			require.NoError(t, writer.Close())

			req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/instances/1/torrents", body)
			req.Header.Set("Content-Type", writer.FormDataContentType())
			rctx := chi.NewRouteContext()
			rctx.URLParams.Add("instanceID", "1")
			req = req.WithContext(context.WithValue(req.Context(), chi.RouteCtxKey, rctx))

			mockSync := &fullMockSyncManager{}
			w := httptest.NewRecorder()
			(&TorrentsHandler{torrentAdder: mockSync}).AddTorrent(w, req)

			require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
			require.Len(t, mockSync.addTorrentFromURLsCalls, 1)
			require.Equal(t, tt.want, mockSync.addTorrentFromURLsCalls[0].options)
		})
	}
}
