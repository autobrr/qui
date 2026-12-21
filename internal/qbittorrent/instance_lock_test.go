// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	lockHashA = "1111111111111111111111111111111111111111"
	lockHashB = "2222222222222222222222222222222222222222"
)

type lockRig struct {
	client  *Client
	sm      *SyncManager
	mu      sync.Mutex
	events  []string
	blocked map[string]chan struct{}
}

func newLockRig(t *testing.T) *lockRig {
	t.Helper()
	r := &lockRig{}
	qbtClient := serveInProcess(qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid"}), http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/api/v2/sync/maindata":
			_, _ = w.Write([]byte(`{"rid":1,"full_update":true,"torrents":{` +
				`"` + lockHashA + `":{"name":"A","save_path":"/data/tv","content_path":"/data/tv/A","category":"tv","state":"stalledUP","progress":1,"auto_tmm":true},` +
				`"` + lockHashB + `":{"name":"B","save_path":"/data/tv","content_path":"/data/tv/B","category":"tv","state":"stalledUP","progress":1}}}`))
		case "/api/v2/app/webapiVersion":
			_, _ = w.Write([]byte("2.11.4"))
		case "/api/v2/torrents/removeTags":
			w.WriteHeader(http.StatusConflict)
		case "/api/v2/torrents/add":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{}`))
		default:
			endpoint := strings.TrimPrefix(req.URL.Path, "/api/v2/")
			r.note("write " + endpoint)
			if release, ok := r.blocked[endpoint]; ok {
				<-release
			}
		}
	}))
	r.client = &Client{
		api:               qbtClient,
		instanceID:        1,
		syncManager:       syncowner.New(qbtClient, qbt.DefaultSyncOptions()),
		optimisticUpdates: ttlcache.New[string, *OptimisticTorrentUpdate](ttlcache.SetDefaultTTL(30 * time.Second)),
	}
	r.client.updateHealthStatus(true)
	r.sm = NewSyncManager(&ClientPool{clients: map[int]*Client{1: r.client}}, nil)
	return r
}

func (r *lockRig) open(t *testing.T, blocked ...string) {
	t.Helper()
	r.blocked = map[string]chan struct{}{}
	for _, endpoint := range blocked {
		r.blocked[endpoint] = make(chan struct{})
	}
	require.NoError(t, r.client.syncManager.Sync(t.Context()))
}

func (r *lockRig) note(event string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.events = append(r.events, event)
}

func (r *lockRig) seen() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.events)
}

func (r *lockRig) release(endpoint string) { close(r.blocked[endpoint]) }

func (r *lockRig) setLocation(ctx context.Context, actor Actor) <-chan error {
	done := make(chan error, 1)
	go func() { done <- r.sm.SetLocation(ctx, 1, []string{lockHashA}, "/data/movies", actor) }()
	return done
}

func (r *lockRig) setCategory(ctx context.Context, actor Actor) <-chan error {
	done := make(chan error, 1)
	go func() { done <- r.sm.SetCategory(ctx, 1, []string{lockHashB}, "movies", actor) }()
	return done
}

func (r *lockRig) startTransfer(ctx context.Context) <-chan error {
	done := make(chan error, 1)
	go func() {
		done <- r.sm.RunAlone(ctx, 1, func() error {
			r.note("start")
			return nil
		})
	}()
	return done
}

func TestATransferStartWaitsForAWriteInFlight(t *testing.T) {
	t.Parallel()
	r := newLockRig(t)
	synctest.Test(t, func(t *testing.T) {
		r.open(t, "torrents/setLocation")
		write := r.setLocation(t.Context(), userActor)
		synctest.Wait()

		start := r.startTransfer(t.Context())
		synctest.Wait()
		require.Equal(t, []string{"write torrents/setLocation"}, r.seen())

		r.release("torrents/setLocation")
		require.NoError(t, <-write)
		require.NoError(t, <-start)
		require.Equal(t, []string{"write torrents/setLocation", "start"}, r.seen())
	})
}

func TestAWriteWaitsBehindAWaitingStart(t *testing.T) {
	t.Parallel()
	r := newLockRig(t)
	synctest.Test(t, func(t *testing.T) {
		r.open(t, "torrents/setLocation")
		first := r.setLocation(t.Context(), userActor)
		synctest.Wait()
		start := r.startTransfer(t.Context())
		synctest.Wait()

		second := r.setCategory(t.Context(), userActor)
		synctest.Wait()
		require.Equal(t, []string{"write torrents/setLocation"}, r.seen())

		r.release("torrents/setLocation")
		require.NoError(t, <-first)
		require.NoError(t, <-start)
		require.NoError(t, <-second)
		require.Equal(t, []string{"write torrents/setLocation", "start", "write torrents/setCategory"}, r.seen())
	})
}

func TestTwoWritesOnOneInstanceRunAtOnce(t *testing.T) {
	t.Parallel()
	r := newLockRig(t)
	synctest.Test(t, func(t *testing.T) {
		r.open(t, "torrents/setLocation", "torrents/setCategory")
		first := r.setLocation(t.Context(), userActor)
		second := r.setCategory(t.Context(), userActor)
		synctest.Wait()
		require.ElementsMatch(t, []string{"write torrents/setLocation", "write torrents/setCategory"}, r.seen())

		r.release("torrents/setLocation")
		r.release("torrents/setCategory")
		require.NoError(t, <-first)
		require.NoError(t, <-second)
	})
}

type blockingShareEnder struct {
	sm      *SyncManager
	entered chan struct{}
	proceed chan struct{}
	ended   chan error
	once    sync.Once
}

func (e *blockingShareEnder) SharesActive(int) bool { return true }

func (e *blockingShareEnder) EndShares(ctx context.Context, instanceID int, _ []infohash.Hash, _ TorrentChange) {
	first := false
	e.once.Do(func() { first = true })
	if !first {
		return
	}
	close(e.entered)
	<-e.proceed
	owner := Actor{Kind: ActorUser, Owner: NewHoldOwner("share", 7)}
	e.ended <- e.sm.DeleteTorrents(ctx, instanceID, []string{lockHashB}, false, owner)
}

func TestAShareThatEndsInsideTheGateDoesNotDeadlockWhileAStartWaits(t *testing.T) {
	t.Parallel()
	r := newLockRig(t)
	synctest.Test(t, func(t *testing.T) {
		r.open(t)
		ender := &blockingShareEnder{sm: r.sm, entered: make(chan struct{}), proceed: make(chan struct{}), ended: make(chan error, 1)}
		r.sm.SetShareEnder(ender)

		write := r.setLocation(t.Context(), userActor)
		<-ender.entered
		start := r.startTransfer(t.Context())
		synctest.Wait()

		close(ender.proceed)
		require.NoError(t, <-ender.ended)
		require.NoError(t, <-write)
		require.NoError(t, <-start)
		require.Equal(t, []string{"write torrents/delete", "write torrents/setLocation", "start"}, r.seen())
	})
}

func TestTheWritesOfALockedBulkActionPassAWaitingStart(t *testing.T) {
	t.Parallel()
	r := newLockRig(t)
	synctest.Test(t, func(t *testing.T) {
		r.open(t)
		actor, release, err := r.sm.LockWrites(t.Context(), []int{1}, userActor)
		require.NoError(t, err)
		start := r.startTransfer(t.Context())
		synctest.Wait()

		require.NoError(t, <-r.setLocation(t.Context(), actor))
		require.Equal(t, []string{"write torrents/setLocation"}, r.seen())

		release()
		require.NoError(t, <-start)
		require.Equal(t, []string{"write torrents/setLocation", "start"}, r.seen())
	})
}

func TestAnAdmittedProxyWriteHoldsTheLockUntilItsRelease(t *testing.T) {
	t.Parallel()
	r := newLockRig(t)
	synctest.Test(t, func(t *testing.T) {
		r.open(t)
		release, err := r.sm.passGate(t.Context(), 1, Change{Kind: ChangeSetLocation, Path: "/data/movies"}.On([]string{lockHashA}), userActor)
		require.NoError(t, err)
		start := r.startTransfer(t.Context())
		synctest.Wait()
		require.Empty(t, r.seen())

		release()
		require.NoError(t, <-start)
		require.Equal(t, []string{"start"}, r.seen())
	})
}

func TestAStartThatCannotWaitSeesTheWriteInFlightAndCountsItOnceItEnds(t *testing.T) {
	t.Parallel()
	r := newLockRig(t)
	synctest.Test(t, func(t *testing.T) {
		r.open(t, "torrents/setLocation")
		before := r.sm.FinishedWrites(1)
		write := r.setLocation(t.Context(), userActor)
		synctest.Wait()

		ran, err := r.sm.TryRunAlone(1, func() error { return nil })
		require.NoError(t, err)
		require.False(t, ran)
		require.Equal(t, before, r.sm.FinishedWrites(1), "a write in flight has not finished")

		r.release("torrents/setLocation")
		require.NoError(t, <-write)
		require.Equal(t, before+1, r.sm.FinishedWrites(1))
		ran, err = r.sm.TryRunAlone(1, func() error { return nil })
		require.NoError(t, err)
		require.True(t, ran)
	})
}

func TestEachWriteOfQuiCountsAsAnEdit(t *testing.T) {
	t.Parallel()
	r := newLockRig(t)
	r.open(t)
	counts := func(name string, write func() error, wantErr bool) {
		t.Helper()
		before := r.sm.Edits(1)
		if err := write(); wantErr {
			require.Error(t, err, name)
		} else {
			require.NoError(t, err, name)
		}
		require.Greater(t, r.sm.Edits(1), before, name)
	}

	counts("a write through the gate", func() error { return <-r.setCategory(t.Context(), userActor) }, false)
	finished := r.sm.FinishedWrites(1)
	counts("a tag", func() error { return r.sm.AddTags(t.Context(), 1, []string{lockHashA}, "kept") }, false)
	require.Equal(t, finished, r.sm.FinishedWrites(1), "a tag passes no write gate")
	counts("a write that fails can still have changed the torrent", func() error {
		return r.sm.RemoveTags(t.Context(), 1, []string{lockHashB}, "kept")
	}, true)
	seen := len(r.seen())
	counts("a new category", func() error { return r.sm.CreateCategory(t.Context(), 1, "new", "/data/new") }, false)
	require.Equal(t, []string{"write torrents/createCategory"}, r.seen()[seen:], "the write gate asks qBittorrent nothing")
	require.Equal(t, finished+1, r.sm.FinishedWrites(1), "a new category passes the write gate")
	counts("a preference save that names no default path", func() error {
		return r.sm.SetAppPreferences(t.Context(), 1, map[string]any{"dht": false}, userActor)
	}, false)
	require.Equal(t, finished+1, r.sm.FinishedWrites(1), "a preference save that names no default path passes no write gate")
	counts("an added torrent", func() error {
		_, err := r.sm.AddTorrent(t.Context(), 1, []byte("d4:infod4:name1:Xee"), nil)
		return err
	}, false)
}
