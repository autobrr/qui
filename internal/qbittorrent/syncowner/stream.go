// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package syncowner

import (
	"context"
	"errors"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"
)

type streamLoop struct {
	instanceID int
	initial    *syncRun
	done       chan struct{}
}

func (o *Owner) Start(ctx context.Context, instanceID int) error {
	initial := o.startStream(instanceID)
	if initial == nil {
		return context.Canceled
	}
	return wait(ctx, initial)
}

func (o *Owner) startStream(instanceID int) *syncRun {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.background.Err() != nil {
		return nil
	}
	if o.stream == nil {
		o.stream = &streamLoop{instanceID: instanceID, initial: newRun(), done: make(chan struct{})}
		o.connecting.Store(o.stream)
		go o.runStream(o.background, o.stream)
	}
	return o.stream.initial
}

func (s *streamLoop) finishStart(err error) {
	select {
	case <-s.initial.done:
	default:
		s.initial.err = err
		close(s.initial.done)
	}
}

func (o *Owner) Streaming() bool {
	return o.sync.Streaming()
}

func (o *Owner) receiving() bool {
	return o.connecting.Load() != nil || o.sync.Streaming()
}

func (o *Owner) runStream(ctx context.Context, s *streamLoop) {
	defer close(s.done)
	defer o.connecting.Store(nil)
	defer s.finishStart(context.Canceled)
	const minDelay = 2 * time.Second
	const maxDelay = time.Minute
	delay := minDelay
	for ctx.Err() == nil {
		start := time.Now()
		err := o.sync.Stream(ctx, 45*time.Second)
		o.connecting.Store(nil)
		if ctx.Err() != nil {
			return
		}
		unsupported := errors.Is(err, qbt.ErrSyncEventsUnsupported) || errors.Is(err, qbt.ErrUnexpectedContentType)
		preempted := errors.Is(err, context.Canceled) || errors.Is(err, qbt.ErrSyncBusy)
		if preempted || time.Since(start) >= maxDelay {
			delay = minDelay
		}
		event := log.Debug().Int("instanceID", s.instanceID).Str("transport", "poll")
		if !unsupported {
			event.Dur("retryIn", delay)
		}
		event.Msg("Using polling for qBittorrent library updates")
		if !preempted || o.sync.SnapshotUnchecked() == nil {
			s.finishStart(o.Sync(context.WithoutCancel(ctx)))
		} else {
			s.finishStart(nil)
		}
		if unsupported {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
			delay = min(2*delay, maxDelay)
			o.connecting.Store(s)
		}
	}
}

func (o *Owner) onUpdate(callback func(qbt.SyncUpdate)) func(qbt.SyncUpdate) {
	return func(update qbt.SyncUpdate) {
		if callback != nil {
			callback(update)
		}
		if s := o.connecting.Load(); s != nil && o.sync.Streaming() {
			o.connecting.Store(nil)
			log.Debug().Int("instanceID", s.instanceID).Str("transport", "sse").Msg("Streaming qBittorrent library updates")
			s.finishStart(nil)
		}
	}
}
