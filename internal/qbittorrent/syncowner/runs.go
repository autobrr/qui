// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package syncowner

import (
	"context"
	"time"
)

const addSyncDelay = 200 * time.Millisecond

type syncRun struct {
	done     chan struct{}
	err      error
	panicked any
}

type dueRun struct {
	*syncRun
	at    time.Time
	timer *time.Timer
}

func newRun() *syncRun {
	return &syncRun{done: make(chan struct{})}
}

func (o *Owner) Poll(ctx context.Context) error {
	if stream := o.connecting.Load(); stream != nil {
		if o.sync.SnapshotUnchecked() == nil {
			return wait(ctx, stream.initial)
		}
		return nil
	}
	if o.sync.Streaming() {
		return nil
	}
	return o.Sync(ctx)
}

func (o *Owner) Sync(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	o.mu.Lock()
	if o.background.Err() != nil {
		o.mu.Unlock()
		return context.Canceled
	}
	run := o.startLocked(ctx, false)
	o.mu.Unlock()
	return wait(ctx, run)
}

func (o *Owner) SyncNext(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	o.mu.Lock()
	if o.background.Err() != nil {
		o.mu.Unlock()
		return context.Canceled
	}
	run := o.running
	if run == nil {
		run = o.startLocked(ctx, false)
	} else {
		if o.next == nil {
			o.next, o.nextCtx = o.queuedLocked(), ctx
		}
		run = o.next
	}
	o.mu.Unlock()
	return wait(ctx, run)
}

func wait(ctx context.Context, run *syncRun) error {
	select {
	case <-run.done:
		if run.panicked != nil {
			panic(run.panicked)
		}
		return run.err
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (o *Owner) SyncAfterAdd() {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.background.Err() != nil || o.receiving() {
		return
	}
	o.addShownAt = time.Now().Add(addSyncDelay)
	o.scheduleLocked()
}

func (o *Owner) PendingSync(dueWithin time.Duration) <-chan struct{} {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.due != nil && time.Until(o.due.at) <= dueWithin {
		return o.due.done
	}
	if o.running != nil {
		return o.running.done
	}
	return nil
}

func (o *Owner) Stop() {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.stop()
	if o.due != nil {
		o.due.timer.Stop()
		if o.due.syncRun != o.next {
			close(o.due.done)
		}
		o.due = nil
	}
	if o.next != nil {
		o.next.err = context.Canceled
		close(o.next.done)
		o.next, o.nextCtx = nil, nil
	}
}

func (o *Owner) Wait() {
	o.mu.Lock()
	stream, running := o.stream, o.running
	o.mu.Unlock()
	if stream != nil {
		<-stream.done
	}
	if running != nil {
		<-running.done
	}
}

func (o *Owner) Close() {
	o.Stop()
	o.Wait()
}

func (o *Owner) RefreshStale() {
	if !o.stale() {
		return
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.background.Err() == nil && o.due == nil && o.stale() {
		o.startLocked(o.background, true)
	}
}

func (o *Owner) refreshForRead() {
	neverSynced := o.sync.LastSyncTime().IsZero()
	o.RefreshStale()
	if !neverSynced || !o.readsSync {
		return
	}
	if next := o.nextSync(); next != nil {
		select {
		case <-next:
		case <-time.After(o.firstSyncWait):
		}
	}
}

func (o *Owner) nextSync() <-chan struct{} {
	o.mu.Lock()
	defer o.mu.Unlock()
	switch {
	case o.running != nil:
		return o.running.done
	case o.due != nil:
		return o.due.done
	case o.stream != nil:
		select {
		case <-o.stream.initial.done:
		default:
			return o.stream.initial.done
		}
	}
	return nil
}

func (o *Owner) stale() bool {
	return o.readsSync && time.Since(o.sync.LastSyncTime()) > o.interval && !o.receiving()
}

func (o *Owner) startLocked(ctx context.Context, background bool) *syncRun {
	if o.running != nil {
		return o.running
	}
	run := o.queuedLocked()
	o.next, o.nextCtx = nil, nil
	if o.due != nil {
		o.due.timer.Stop()
		o.due = nil
	}
	o.lastStart = time.Now()
	if !o.lastStart.Before(o.addShownAt) {
		o.addShownAt = time.Time{}
	}
	o.running = run
	o.scheduleLocked()
	go o.execute(ctx, run, background)
	return run
}

func (o *Owner) queuedLocked() *syncRun {
	switch {
	case o.next != nil:
		return o.next
	case o.due != nil:
		return o.due.syncRun
	}
	return newRun()
}

func (o *Owner) execute(ctx context.Context, run *syncRun, background bool) {
	defer func() {
		run.panicked = recover()
		o.mu.Lock()
		o.running = nil
		switch {
		case o.next != nil:
			o.startLocked(o.nextCtx, false)
		case o.due != nil:
			o.due.timer.Reset(time.Until(o.due.at))
		}
		o.mu.Unlock()
		close(run.done)
		if background && run.panicked != nil {
			panic(run.panicked)
		}
	}()
	run.err = o.sync.Sync(context.WithoutCancel(ctx))
}

func (o *Owner) scheduleLocked() {
	if o.addShownAt.IsZero() || o.due != nil {
		return
	}
	at := o.addShownAt
	if earliest := o.lastStart.Add(o.interval); earliest.After(at) {
		at = earliest
	}
	due := &dueRun{syncRun: o.queuedLocked(), at: at}
	due.timer = time.AfterFunc(time.Until(at), func() { o.startDue(due) })
	o.due = due
}

func (o *Owner) startDue(due *dueRun) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.due == due {
		o.startLocked(o.background, true)
	}
}
