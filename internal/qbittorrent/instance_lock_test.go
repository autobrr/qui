// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"fmt"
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
		release, err := r.sm.Admit(t.Context(), 1, Change{Kind: ChangeSetLocation, Path: "/data/movies"}.On([]string{lockHashA}), userActor)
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

func (l *writeLock) editCount() uint64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.edits
}

func TestAWriteCountsOnTheTorrentsThatItNames(t *testing.T) {
	t.Parallel()
	hashes := infohash.ParseAll([]string{lockHashA, lockHashB, "3333333333333333333333333333333333333333"})
	a, b, unknown := hashes[0], hashes[1], hashes[2]
	r := newLockRig(t)
	r.open(t)
	lock := r.sm.instanceLocks.of(1)
	_, closeEdits := r.sm.OpenEdits(1)
	defer closeEdits()

	require.NoError(t, <-r.setCategory(t.Context(), userActor))
	require.Equal(t, lock.editCount(), r.sm.LastWriteOn(1, []infohash.Hash{b}))
	require.Zero(t, r.sm.LastWriteOn(1, []infohash.Hash{a}), "the write named B only")

	onB, finished := lock.editCount(), r.sm.FinishedWrites(1)
	require.NoError(t, r.sm.AddTags(t.Context(), 1, []string{lockHashA}, "kept"))
	require.Equal(t, lock.editCount(), r.sm.LastWriteOn(1, []infohash.Hash{a}), "a tag counts as a write on its torrent")
	require.Equal(t, onB, r.sm.LastWriteOn(1, []infohash.Hash{b}))
	require.Equal(t, finished, r.sm.FinishedWrites(1), "a tag passes no write gate")

	beforeFailed := lock.editCount()
	require.Error(t, r.sm.RemoveTags(t.Context(), 1, []string{lockHashB}, "kept"))
	require.Greater(t, r.sm.LastWriteOn(1, []infohash.Hash{b}), beforeFailed, "a write that fails can still have changed the torrent")

	for _, write := range []struct {
		name   string
		change Change
	}{
		{name: "a write that names a torrent qui does not know", change: Change{Kind: ChangeSetCategory}.On([]string{unknown.String()})},
		{name: "a category of a torrent on Automatic Torrent Management", change: Change{Kind: ChangeSetCategory}.On([]string{lockHashA})},
		{name: "a move, after which another torrent can read the same files", change: Change{Kind: ChangeSetLocation}.On([]string{lockHashA})},
	} {
		release, err := r.sm.Admit(t.Context(), 1, write.change, userActor)
		require.NoError(t, err)
		release()
		require.Equal(t, lock.editCount(), r.sm.LastWriteOn(1, []infohash.Hash{b}), "%s counts on each torrent", write.name)
	}
	seen, finishedBefore := len(r.seen()), r.sm.FinishedWrites(1)
	require.NoError(t, r.sm.CreateCategory(t.Context(), 1, "new", "/data/new"))
	require.Equal(t, []string{"write torrents/createCategory"}, r.seen()[seen:], "the write gate asks qBittorrent nothing")
	require.Equal(t, finishedBefore+1, r.sm.FinishedWrites(1), "a new category passes the write gate")

	beforeAdd := lock.editCount()
	_, err := r.sm.AddTorrent(t.Context(), 1, []byte("d4:infod4:name1:Xee"), nil)
	require.NoError(t, err)
	require.Greater(t, r.sm.LastWriteOn(1, []infohash.Hash{b}), beforeAdd, "an added torrent can read the same files as each torrent")
}

func TestTheWriteRecordKeepsTheWritesThatAnOpenPlanCanSeeOnly(t *testing.T) {
	t.Parallel()
	distinct := func(from, n int) []infohash.Hash {
		raw := make([]string, n)
		for i := range raw {
			raw[i] = fmt.Sprintf("%040x", from+i+1)
		}
		return infohash.ParseAll(raw)
	}
	a := distinct(0, 1)
	var lock writeLock

	lock.noteEdit(a)
	require.Nil(t, lock.touched, "no plan is open, so no write is kept")

	_, closeFirst := lock.openEdits()
	lock.noteEdit(a)
	second, closeSecond := lock.openEdits()
	closeFirst()
	lock.noteEdit(distinct(1, firstPrune))
	require.NotContains(t, lock.touched, a[0], "a write before the oldest open plan goes")
	require.Len(t, lock.touched, firstPrune)
	require.Greater(t, lock.lastWriteOn(distinct(1, 1)), second)

	closeSecond()
	require.Nil(t, lock.touched, "the last plan closed")

	_, closeThird := lock.openEdits()
	defer closeThird()
	lock.noteEdit(distinct(0, touchedLimit))
	require.Len(t, lock.touched, touchedLimit, "the record keeps a write up to the limit")
	lock.noteEdit(distinct(touchedLimit, 1))
	require.Nil(t, lock.touched, "past the limit, the record keeps one count")
	require.Equal(t, lock.editCount(), lock.lastWriteOn(distinct(5*touchedLimit, 1)), "and each torrent counts as written")
}
