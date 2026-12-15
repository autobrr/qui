// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package syncowner_test

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/testutil"
)

const streamFull = "event: maindata\nid: 1\ndata: " + `{"rid":1,"full_update":true,"tags":["stream"]}` + "\n\n"

type streamServer struct {
	polls       atomic.Int32
	connections atomic.Int32
	open        func(*http.Request, int32) *http.Response
}

func (s *streamServer) request(r *http.Request) (*http.Response, error) {
	switch r.URL.Path {
	case "/api/v2/sync/events":
		return s.open(r, s.connections.Add(1)), nil
	case "/api/v2/sync/maindata":
		s.polls.Add(1)
		rec := httptest.NewRecorder()
		_, _ = rec.WriteString(`{"rid":10,"full_update":true,"tags":["poll"]}`)
		return rec.Result(), nil
	default:
		return nil, http.ErrNotSupported
	}
}

func streamReply(body io.ReadCloser) *http.Response {
	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": {"text/event-stream"}},
		Body:       body,
	}
}

func holdStream(r *http.Request) *http.Response {
	reader, writer := io.Pipe()
	context.AfterFunc(r.Context(), func() { writer.CloseWithError(r.Context().Err()) })
	go func() { _, _ = io.WriteString(writer, streamFull) }()
	time.AfterFunc(15*time.Second, func() { _, _ = io.WriteString(writer, ": heartbeat\n\n") })
	return streamReply(reader)
}

func (s *streamServer) owner() *syncowner.Owner {
	client := qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid", APIKey: "test"}).WithHTTPClient(&http.Client{Transport: testutil.RoundTripFunc(s.request)})
	return syncowner.New(client, qbt.DefaultSyncOptions())
}

func TestStreamOwner(t *testing.T) {
	server := &streamServer{open: func(r *http.Request, _ int32) *http.Response { return holdStream(r) }}
	owner := server.owner()
	synctest.Test(t, func(t *testing.T) {
		defer owner.Close()
		ctx, cancel := context.WithCancel(t.Context())
		require.NoError(t, owner.Start(ctx, 1))
		cancel()
		require.NoError(t, owner.Start(t.Context(), 1))
		owner.SyncAfterAdd()
		pass(10 * time.Second)
		require.NoError(t, owner.Poll(t.Context()))
		require.Equal(t, []string{"stream"}, owner.GetTags())
		synctest.Wait()
		require.Zero(t, server.polls.Load())
		require.EqualValues(t, 1, server.connections.Load())
		require.NoError(t, owner.SyncNext(t.Context()))
		require.Equal(t, []string{"poll"}, owner.GetTagsUnchecked())
		require.EqualValues(t, 1, server.polls.Load())
		pass(3 * time.Second)
		require.Equal(t, []string{"stream"}, owner.GetTagsUnchecked())
		require.EqualValues(t, 2, server.connections.Load())
		require.EqualValues(t, 3, owner.SnapshotUnchecked().Number())
	})
}

func TestNoStreamEndpointPollsForLifetime(t *testing.T) {
	for _, status := range []int{http.StatusNotFound, http.StatusOK} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			server := &streamServer{open: func(*http.Request, int32) *http.Response {
				rec := httptest.NewRecorder()
				rec.Header().Set("Content-Type", "text/html")
				rec.WriteHeader(status)
				return rec.Result()
			}}
			owner := server.owner()
			synctest.Test(t, func(t *testing.T) {
				defer owner.Close()
				require.NoError(t, owner.Start(t.Context(), 1))
				require.Equal(t, []string{"poll"}, owner.GetTagsUnchecked())
				pass(2 * time.Minute)
				owner.Snapshot()
				synctest.Wait()
				require.NoError(t, owner.Poll(t.Context()))
				require.EqualValues(t, 1, server.connections.Load())
				require.EqualValues(t, 3, server.polls.Load())
				require.EqualValues(t, 3, owner.SnapshotUnchecked().Number())
			})
		})
	}
}

func TestReopenAfterBrokenStream(t *testing.T) {
	server := &streamServer{open: func(r *http.Request, n int32) *http.Response {
		switch n {
		case 1:
			return streamReply(io.NopCloser(strings.NewReader(streamFull + "event: maindata\nid: 3\ndata: {\"rid\":3}\n\n")))
		case 2:
			return streamReply(io.NopCloser(strings.NewReader(streamFull)))
		default:
			return holdStream(r)
		}
	}}
	owner := server.owner()
	synctest.Test(t, func(t *testing.T) {
		defer owner.Close()
		require.NoError(t, owner.Start(t.Context(), 1))
		synctest.Wait()
		require.Equal(t, []string{"poll"}, owner.GetTagsUnchecked())
		pass(2 * time.Second)
		require.EqualValues(t, 2, server.connections.Load())
		require.EqualValues(t, 2, server.polls.Load())
		pass(3 * time.Second)
		require.EqualValues(t, 2, server.connections.Load())
		pass(time.Second)
		require.Equal(t, []string{"stream"}, owner.GetTagsUnchecked())
		require.EqualValues(t, 5, owner.SnapshotUnchecked().Number())
		pass(time.Minute - time.Nanosecond)
		require.True(t, owner.Streaming())
		pass(time.Nanosecond)
		require.Equal(t, []string{"poll"}, owner.GetTagsUnchecked())
		require.EqualValues(t, 3, server.polls.Load())
		pass(2 * time.Second)
		require.Equal(t, []string{"stream"}, owner.GetTagsUnchecked())
		pass(time.Minute)
		require.False(t, owner.Streaming())
		owner.Close()
		pass(2 * time.Minute)
		require.EqualValues(t, 4, server.connections.Load())
	})
}

func TestColdReadsShareStreamStartup(t *testing.T) {
	server := &streamServer{}
	owner := server.owner()
	synctest.Test(t, func(t *testing.T) {
		server.open = func(r *http.Request, _ int32) *http.Response {
			time.Sleep(3 * time.Second)
			return holdStream(r)
		}
		defer owner.Close()
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		require.ErrorIs(t, owner.Start(ctx, 1), context.DeadlineExceeded)
		result := make(chan []string, 1)
		go func() { result <- owner.GetTags() }()
		synctest.Wait()
		require.NoError(t, owner.Poll(t.Context()))
		require.Equal(t, []string{"stream"}, owner.GetTagsUnchecked())
		require.Equal(t, []string{"stream"}, <-result)
		require.Zero(t, server.polls.Load())
	})
}

func TestStreamStartupWaitsForAnActiveFirstPoll(t *testing.T) {
	ownerBubble(t, func(t *testing.T, owner *syncowner.Owner, qb *syncRequests) {
		defer owner.Close()
		qb.takes = time.Second
		owner.RefreshStale()
		synctest.Wait()
		require.NoError(t, owner.Start(t.Context(), 1))
		require.NotNil(t, owner.SnapshotUnchecked())
		require.Equal(t, []time.Duration{0}, qb.sent())
	})
}

func TestCloseDuringStreamStartup(t *testing.T) {
	server := &streamServer{}
	owner := server.owner()
	synctest.Test(t, func(t *testing.T) {
		server.open = func(r *http.Request, _ int32) *http.Response {
			<-r.Context().Done()
			time.Sleep(time.Second)
			return streamReply(http.NoBody)
		}
		done := make(chan error, 1)
		go func() { done <- owner.Start(t.Context(), 1) }()
		synctest.Wait()
		started := time.Now()
		owner.Close()
		elapsed := time.Since(started)
		require.ErrorIs(t, <-done, context.Canceled)
		require.Equal(t, time.Second, elapsed)
		require.ErrorIs(t, owner.Start(t.Context(), 1), context.Canceled)
		require.ErrorIs(t, owner.Poll(t.Context()), context.Canceled)
		require.Zero(t, server.polls.Load())
		require.Nil(t, owner.SnapshotUnchecked())
	})
}

func TestFirstFrameFailurePollsUntilStreamRecovers(t *testing.T) {
	server := &streamServer{open: func(r *http.Request, n int32) *http.Response {
		if n == 1 {
			return streamReply(io.NopCloser(strings.NewReader("event: maindata\nid: 1\ndata: {\"rid\":1}\n\n")))
		}
		return holdStream(r)
	}}
	owner := server.owner()
	synctest.Test(t, func(t *testing.T) {
		defer owner.Close()
		require.NoError(t, owner.Start(t.Context(), 1))
		require.Equal(t, []string{"poll"}, owner.GetTagsUnchecked())
		require.False(t, owner.Streaming())
		require.NoError(t, owner.Poll(t.Context()))
		require.EqualValues(t, 2, server.polls.Load())
		pass(2 * time.Second)
		require.True(t, owner.Streaming())
		require.Equal(t, []string{"stream"}, owner.GetTagsUnchecked())
		require.EqualValues(t, 3, owner.SnapshotUnchecked().Number())
	})
}
