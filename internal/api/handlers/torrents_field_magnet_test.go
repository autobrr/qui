// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/api/ctxkeys"
	quiqbt "github.com/autobrr/qui/internal/qbittorrent"
)

func TestGetTorrentField_ReaderWithNoAudienceGetsMagnetsHiddenAndOtherFieldsPlain(t *testing.T) {
	t.Parallel()

	const magnet = "magnet:?xt=urn:btih:aaa0000000000000000000000000000000000000&dn=Alpha&tr=https%3A%2F%2Ftracker.example.invalid%2Fmadeuppasskey%2Fannounce"
	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": {{Name: "Alpha", Hash: "aaa0000000000000000000000000000000000000", MagnetURI: magnet}},
	})
	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	noAudience := context.WithValue(context.Background(), ctxkeys.NoAudience, true)

	for _, tc := range []struct {
		field string
		want  string
	}{
		{"magnet_uri", "magnet:?xt=urn%3Abtih%3Aaaa0000000000000000000000000000000000000&dn=Alpha&tr=https%3A%2F%2Ftracker.example.invalid"},
		{"name", "Alpha"},
	} {
		t.Run(tc.field, func(t *testing.T) {
			rec := httptest.NewRecorder()
			handler.GetTorrentField(rec, newTorrentFieldRequestWithContext(noAudience, t, instanceIDs["alpha"], map[string]any{"field": tc.field, "hashes": []string{"aaa0000000000000000000000000000000000000"}}))
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var response quiqbt.TorrentFieldResponse
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
			require.Equal(t, []string{tc.want}, response.Values)
		})
	}
}
