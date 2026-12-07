// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"maps"
	"math"
	"slices"
	"sync"
	"sync/atomic"

	"golang.org/x/sync/semaphore"

	"github.com/autobrr/qui/pkg/infohash"
)

const (
	aloneWeight  = math.MaxInt64
	touchedLimit = 16384
	firstPrune   = 1024
)

type instanceLocks struct {
	mu    sync.Mutex
	locks map[int]*writeLock
}

type writeLock struct {
	sem      *semaphore.Weighted
	finished atomic.Uint64

	mu         sync.Mutex
	edits      uint64
	everything uint64
	touched    map[infohash.Hash]uint64
	pruneAt    int
	open       map[uint64]int
}

func (l *writeLock) releaseWrite(touched []infohash.Hash) {
	l.finished.Add(1)
	l.noteEdit(touched)
	l.sem.Release(1)
}

func (l *writeLock) noteEdit(touched []infohash.Hash) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.edits++
	if len(l.open) == 0 {
		return
	}
	if touched == nil || len(touched) > touchedLimit {
		l.everything, l.touched = l.edits, nil
		return
	}
	if l.touched == nil {
		l.touched = make(map[infohash.Hash]uint64, len(touched))
	}
	for _, hash := range touched {
		l.touched[hash] = l.edits
	}
	if len(l.touched) > max(l.pruneAt, firstPrune) {
		l.prune()
	}
}

func (l *writeLock) prune() {
	oldest := uint64(math.MaxUint64)
	for mark := range l.open {
		oldest = min(oldest, mark)
	}
	maps.DeleteFunc(l.touched, func(_ infohash.Hash, at uint64) bool { return at <= oldest })
	if len(l.touched) > touchedLimit {
		l.everything, l.touched = l.edits, nil
	}
	l.pruneAt = min(2*len(l.touched), touchedLimit)
}

func (l *writeLock) openEdits() (uint64, func()) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.open == nil {
		l.open = make(map[uint64]int)
	}
	mark := l.edits
	l.open[mark]++
	return mark, sync.OnceFunc(func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		if l.open[mark]--; l.open[mark] == 0 {
			delete(l.open, mark)
		}
		if len(l.open) == 0 {
			l.touched, l.pruneAt = nil, 0
		}
	})
}

func (l *writeLock) lastWriteOn(hashes []infohash.Hash) uint64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	last := l.everything
	for _, hash := range hashes {
		last = max(last, l.touched[hash])
	}
	return last
}

func (l *instanceLocks) of(instanceID int) *writeLock {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.locks == nil {
		l.locks = map[int]*writeLock{}
	}
	lock := l.locks[instanceID]
	if lock == nil {
		lock = &writeLock{sem: semaphore.NewWeighted(aloneWeight)}
		l.locks[instanceID] = lock
	}
	return lock
}

type lockedWrites struct {
	locks       *instanceLocks
	instanceIDs []int
}

func (sm *SyncManager) FinishedWrites(instanceID int) uint64 {
	return sm.instanceLocks.of(instanceID).finished.Load()
}

func (sm *SyncManager) Edits(instanceID int) uint64 {
	lock := sm.instanceLocks.of(instanceID)
	lock.mu.Lock()
	defer lock.mu.Unlock()
	return lock.edits
}

func (sm *SyncManager) OpenEdits(instanceID int) (uint64, func()) {
	return sm.instanceLocks.of(instanceID).openEdits()
}

func (sm *SyncManager) LastWriteOn(instanceID int, hashes []infohash.Hash) uint64 {
	return sm.instanceLocks.of(instanceID).lastWriteOn(hashes)
}

func (sm *SyncManager) RunAlone(ctx context.Context, instanceID int, run func() error) error {
	lock := sm.instanceLocks.of(instanceID)
	if err := lock.sem.Acquire(ctx, aloneWeight); err != nil {
		return err
	}
	defer lock.sem.Release(aloneWeight)
	return run()
}

func (sm *SyncManager) TryRunAlone(instanceID int, run func() error) (ran bool, err error) {
	lock := sm.instanceLocks.of(instanceID)
	if !lock.sem.TryAcquire(aloneWeight) {
		return false, nil
	}
	defer lock.sem.Release(aloneWeight)
	return true, run()
}

func (sm *SyncManager) LockWrites(ctx context.Context, instanceIDs []int, actor Actor) (Actor, func(), error) {
	ids := slices.Compact(slices.Sorted(slices.Values(instanceIDs)))
	acquired := make([]*writeLock, 0, len(ids))
	release := func() {
		for _, lock := range slices.Backward(acquired) {
			lock.releaseWrite(nil)
		}
	}
	for _, id := range ids {
		lock := sm.instanceLocks.of(id)
		if err := lock.sem.Acquire(ctx, 1); err != nil {
			release()
			return actor, nil, err
		}
		acquired = append(acquired, lock)
	}
	actor.locked = &lockedWrites{locks: &sm.instanceLocks, instanceIDs: ids}
	return actor, sync.OnceFunc(release), nil
}

func (sm *SyncManager) lockWrite(ctx context.Context, instanceID int, actor Actor) (func(touched []infohash.Hash), error) {
	if actor.Owner != (HoldOwner{}) {
		return func([]infohash.Hash) {}, nil
	}
	if locked := actor.locked; locked != nil && locked.locks == &sm.instanceLocks && slices.Contains(locked.instanceIDs, instanceID) {
		return func([]infohash.Hash) {}, nil
	}
	lock := sm.instanceLocks.of(instanceID)
	if err := lock.sem.Acquire(ctx, 1); err != nil {
		return nil, err
	}
	var once sync.Once
	return func(touched []infohash.Hash) { once.Do(func() { lock.releaseWrite(touched) }) }, nil
}
