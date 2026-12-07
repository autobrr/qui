// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"io"
	"net"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

type listenSignal struct {
	open func()
	base http.RoundTripper
}

func (l *listenSignal) RoundTrip(r *http.Request) (*http.Response, error) {
	var body []byte
	if r.Body != nil {
		var err error
		body, err = io.ReadAll(r.Body)
		if err != nil {
			return nil, err
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
	}
	resp, err := l.base.RoundTrip(r)
	if err == nil && bytes.Contains(body, []byte(`"subscriptions/listen"`)) {
		l.open()
	}
	return resp, err
}

func TestShutdownEndsTheListenStreamOfAnMCPClientAndFinishesItsToolCall(t *testing.T) {
	stub := qbtstub.New(t, t.TempDir())
	stub.Add(qbtstub.Torrent{Hash: stubHashA, Name: "Example.Show.S01.1080p.WEB-DL-GRP"})
	deps, db := newTestDependenciesWithDB(t)
	turnMCPOn(t, deps)
	_, err := deps.InstanceStore.Create(t.Context(), "stub", stub.URL, "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	key := newUsedAPIKey(t, db, "script", models.AllPermissions(), nil)

	server := NewServer(deps)
	server.server.Handler, err = server.Handler()
	require.NoError(t, err)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	served := make(chan error, 1)
	go func() { served <- server.server.Serve(listener) }()

	plain := http.DefaultTransport.(*http.Transport).Clone()
	plain.DisableCompression = true
	opened := make(chan struct{})
	listening := &listenSignal{open: sync.OnceFunc(func() { close(opened) }), base: apiKeyTransport{key: key, base: plain}}
	client := mcp.NewClient(&mcp.Implementation{Name: "qui-test", Version: "test"}, &mcp.ClientOptions{
		ToolListChangedHandler: func(context.Context, *mcp.ToolListChangedRequest) {},
	})
	session, err := client.Connect(t.Context(), &mcp.StreamableClientTransport{
		Endpoint:   "http://" + listener.Addr().String() + "/api/mcp",
		HTTPClient: &http.Client{Transport: listening},
		MaxRetries: -1,
	}, nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = session.Close() })
	<-opened

	recheckStarted := make(chan struct{})
	startRecheck := sync.OnceFunc(func() { close(recheckStarted) })
	stub.SetOnWrite(func(endpoint string) {
		if endpoint == "torrents/recheck" {
			startRecheck()
			<-server.stopping.Done()
		}
	})
	type answer struct {
		result *mcp.CallToolResult
		err    error
	}
	answered := make(chan answer, 1)
	go func() {
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "change_torrents", Arguments: jsontext.Value(mcpToolInputs["change_torrents"])})
		answered <- answer{result, err}
	}()
	<-recheckStarted

	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	require.NoError(t, server.Shutdown(ctx), "Shutdown waited on the open listen stream")
	require.ErrorIs(t, <-served, http.ErrServerClosed)

	got := <-answered
	require.NoError(t, got.err)
	require.False(t, got.result.IsError, toolText(got.result))
}
