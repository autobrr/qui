// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package syncowner

import (
	"cmp"
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/buildinfo"
)

type Owner struct {
	sync          *qbt.SyncManager
	readsSync     bool
	interval      time.Duration
	firstSyncWait time.Duration
	background    context.Context
	leftOutAt     atomic.Uint64

	mu                  sync.Mutex
	running             *syncRun
	next                *syncRun
	nextCtx             context.Context
	due                 *dueRun
	lastStart           time.Time
	lastSuccessfulStart time.Time
	addShownAt          time.Time
}

func New(client *qbt.Client, options qbt.SyncOptions) *Owner {
	options.SealSnapshots = options.SealSnapshots || testing.Testing() || !buildinfo.IsRelease(buildinfo.Version)
	o := &Owner{
		readsSync:     options.DynamicSync,
		interval:      options.SyncInterval,
		firstSyncWait: cmp.Or(client.GetHTTPClient().Timeout, qbt.DefaultTimeout),
		background:    context.Background(),
	}
	onLeftOut := options.OnTorrentsLeftOut
	options.OnTorrentsLeftOut = func(hashes []string) {
		o.leftOutAt.Store(o.sync.SnapshotUnchecked().Number())
		if onLeftOut != nil {
			onLeftOut(hashes)
		}
	}
	o.sync = qbt.NewSyncManager(client, options)
	return o
}

func (o *Owner) LeftOutTorrents(snapshot *qbt.SyncSnapshot) bool {
	return snapshot != nil && snapshot.Number() == o.leftOutAt.Load()
}

func (o *Owner) Snapshot() *qbt.SyncSnapshot {
	o.refreshForRead()
	return o.sync.SnapshotUnchecked()
}

func (o *Owner) SnapshotUnchecked() *qbt.SyncSnapshot {
	return o.sync.SnapshotUnchecked()
}

func (o *Owner) LastSyncTime() time.Time {
	return o.sync.LastSyncTime()
}

func (o *Owner) LastSyncStart() time.Time {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.lastStart
}

func (o *Owner) LastSuccessfulSyncTime() time.Time {
	return o.sync.LastSuccessfulSyncTime()
}

func (o *Owner) LastSuccessfulSyncStart() time.Time {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.lastSuccessfulStart
}

func (o *Owner) GetServerStateUnchecked() qbt.ServerState {
	return o.sync.GetServerStateUnchecked()
}

func (o *Owner) GetCategories() map[string]qbt.Category {
	o.refreshForRead()
	return o.sync.GetCategoriesUnchecked()
}

func (o *Owner) GetCategoriesUnchecked() map[string]qbt.Category {
	return o.sync.GetCategoriesUnchecked()
}

func (o *Owner) GetTags() []string {
	o.refreshForRead()
	return o.sync.GetTagsUnchecked()
}

func (o *Owner) GetTagsUnchecked() []string {
	return o.sync.GetTagsUnchecked()
}

func (o *Owner) GetTrackers() map[string][]string {
	o.refreshForRead()
	return o.sync.GetTrackersUnchecked()
}

func (o *Owner) GetTrackersUnchecked() map[string][]string {
	return o.sync.GetTrackersUnchecked()
}

func (o *Owner) Trackers() *qbt.TrackerManager {
	return o.sync.Trackers()
}
