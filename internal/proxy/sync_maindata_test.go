// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil"
)

func TestReadMainDataHint(t *testing.T) {
	for _, tc := range []struct {
		name    string
		body    string
		want    mainDataHint
		wantErr bool
	}{
		{
			name: "full update before torrents skips scanning torrent entries",
			body: `{"rid":2,"full_update":true,"torrents":{"` + proxyHashA + `":{"name":"sample"}}}`,
			want: mainDataHint{RID: 2, FullUpdate: true, HasTorrents: false},
		},
		{
			name: "torrents before full update",
			body: `{"torrents":{"` + proxyHashA + `":{"name":"sample"}},"full_update":true,"rid":3}`,
			want: mainDataHint{RID: 3, FullUpdate: true, HasTorrents: true},
		},
		{
			name: "zero rid with torrents",
			body: `{"rid":0,"torrents":{"` + proxyHashA + `":{}}}`,
			want: mainDataHint{RID: 0, FullUpdate: false, HasTorrents: true},
		},
		{
			name: "zero rid with empty torrents",
			body: `{"rid":0,"torrents":{}}`,
			want: mainDataHint{RID: 0, FullUpdate: false, HasTorrents: false},
		},
		{
			name: "null fields ignored",
			body: `{"rid":null,"full_update":null,"torrents":null}`,
			want: mainDataHint{},
		},
		{
			name: "null document",
			body: `null`,
			want: mainDataHint{},
		},
		{
			name:    "non-object root fails",
			body:    `[]`,
			wantErr: true,
		},
		{
			name:    "invalid rid type fails",
			body:    `{"rid":"abc"}`,
			wantErr: true,
		},
		{
			name:    "invalid full_update type fails",
			body:    `{"full_update":"yes"}`,
			wantErr: true,
		},
		{
			name:    "invalid torrents type fails",
			body:    `{"torrents":[]}`,
			wantErr: true,
		},
		{
			name:    "trailing token fails",
			body:    `{"rid":1}{"rid":2}`,
			wantErr: true,
		},
		{
			name:    "truncated object fails",
			body:    `{"rid":0,"torrents":{"` + proxyHashA + `":{`,
			wantErr: true,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := readMainDataHint(strings.NewReader(tc.body), "")
			if tc.wantErr {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			require.Equal(t, tc.want, got)
		})
	}
}

func TestBufferPoolDropsOversizedBuffers(t *testing.T) {
	pool := NewBufferPool()
	oversized := make([]byte, maxPooledBufferSize+1)
	pool.Put(oversized)

	got := pool.Get()
	require.LessOrEqual(t, cap(got), maxPooledBufferSize)
}

func BenchmarkHandleSyncMainData(b *testing.B) {
	previous := log.Logger
	log.Logger = zerolog.Nop()
	b.Cleanup(func() { log.Logger = previous })

	const numTorrents = 10000
	var payload bytes.Buffer
	payload.WriteString(`{"rid":1,"full_update":true,"categories":{"movies":{"name":"movies","savePath":"/downloads/movies"}},"tags":["cross-seed"],"server_state":{"dl_info_speed":1024,"up_info_speed":2048},"torrents":{`)
	for i := range numTorrents {
		if i > 0 {
			payload.WriteByte(',')
		}
		fmt.Fprintf(&payload, `"%040x":{"name":"Example.Movie.%d.1080p.WEB-DL-GRP","size":4294967296,"progress":1,"state":"uploading","save_path":"/downloads/movies","category":"movies","tags":"cross-seed","tracker":"https://tracker.example/announce"}`, i, i)
	}
	payload.WriteString(`}}`)
	plainBody := payload.Bytes()

	var gzBuf bytes.Buffer
	gzw := gzip.NewWriter(&gzBuf)
	_, err := gzw.Write(plainBody)
	require.NoError(b, err)
	require.NoError(b, gzw.Close())
	gzipBody := gzBuf.Bytes()

	instanceURL, err := url.Parse("http://qbittorrent.example")
	require.NoError(b, err)
	route := chi.NewRouteContext()
	route.URLParams.Add("api-key", "abc123")
	ctx := context.WithValue(b.Context(), chi.RouteCtxKey, route)
	ctx = context.WithValue(ctx, ClientAPIKeyContextKey, &models.ClientAPIKey{ClientName: "bench-client", InstanceID: 1})
	ctx = context.WithValue(ctx, InstanceIDContextKey, 1)
	ctx = context.WithValue(ctx, proxyContextKey, &proxyContext{instanceID: 1, instanceURL: instanceURL})

	for _, tc := range []struct {
		name     string
		encoding string
		body     []byte
	}{
		{"plain_10k_torrents", "", plainBody},
		{"gzip_10k_torrents", "gzip", gzipBody},
	} {
		b.Run(tc.name, func(b *testing.B) {
			handler := NewHandler(nil, nil, nil, nil, nil, nil, "/")
			handler.proxy.Transport = testutil.RoundTripFunc(func(req *http.Request) (*http.Response, error) {
				header := http.Header{"Content-Type": {"application/json"}}
				if tc.encoding != "" {
					header.Set("Content-Encoding", tc.encoding)
				}
				return &http.Response{
					StatusCode:    http.StatusOK,
					Header:        header,
					Request:       req,
					ContentLength: int64(len(tc.body)),
					Body:          io.NopCloser(bytes.NewReader(tc.body)),
				}, nil
			})
			req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/proxy/abc123/api/v2/sync/maindata", nil)
			b.ReportAllocs()
			for b.Loop() {
				w := &discardResponseWriter{header: make(http.Header)}
				handler.handleSyncMainData(w, req)
			}
		})
	}
}

type discardResponseWriter struct {
	header http.Header
}

func (d *discardResponseWriter) Header() http.Header         { return d.header }
func (d *discardResponseWriter) WriteHeader(int)             {}
func (d *discardResponseWriter) Write(p []byte) (int, error) { return len(p), nil }
