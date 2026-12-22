// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"math"
	"slices"
	"sync"
	"sync/atomic"

	"golang.org/x/sync/semaphore"
)

const aloneWeight = math.MaxInt64

type instanceLocks struct {
	mu    sync.Mutex
	locks map[int]*writeLock
}

type writeLock struct {
	sem      *semaphore.Weighted
	finished atomic.Uint64
	edits    atomic.Uint64
}

func (l *writeLock) releaseWrite() {
	l.finished.Add(1)
	l.edits.Add(1)
	l.sem.Release(1)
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

func (sm *SyncManager) noteEdit(instanceID int) {
	sm.instanceLocks.of(instanceID).edits.Add(1)
}

func (sm *SyncManager) Edits(instanceID int) uint64 {
	return sm.instanceLocks.of(instanceID).edits.Load()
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
			lock.releaseWrite()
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

func (sm *SyncManager) lockWrite(ctx context.Context, instanceID int, actor Actor) (func(), error) {
	if actor.Owner != (HoldOwner{}) {
		return func() {}, nil
	}
	if locked := actor.locked; locked != nil && locked.locks == &sm.instanceLocks && slices.Contains(locked.instanceIDs, instanceID) {
		return func() {}, nil
	}
	lock := sm.instanceLocks.of(instanceID)
	if err := lock.sem.Acquire(ctx, 1); err != nil {
		return nil, err
	}
	return sync.OnceFunc(lock.releaseWrite), nil
}
