// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"fmt"
	"maps"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"weak"

	"github.com/Masterminds/semver/v3"
	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/avast/retry-go"
	"github.com/pkg/errors"
	"github.com/rs/zerolog/log"
	"golang.org/x/sync/singleflight"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/pkg/infohash"
)

func splitHostUserinfo(host string) (cleanHost, user, pass string) {
	u, err := url.Parse(host)
	if err != nil || u.User == nil {
		return host, "", ""
	}
	user = u.User.Username()
	pass, _ = u.User.Password()
	u.User = nil
	return u.String(), user, pass
}

var errInvalidWebAPIVersion = errors.New("invalid qBittorrent WebAPI version")

const peerSyncIdleTimeout = 5 * time.Minute

type peerSyncEntry struct {
	manager  *qbt.PeerSyncManager
	lastUsed time.Time
	timer    *time.Timer
}

type Client struct {
	api                  *qbt.Client
	instanceID           int
	version              *semver.Version
	lastHealthCheck      time.Time
	isHealthy            bool
	syncManager          *syncowner.Owner
	peerSyncManager      map[infohash.Hash]*peerSyncEntry
	optimisticUpdates    *ttlcache.Cache[string, *OptimisticTorrentUpdate]
	trackerExclusions    map[string]map[string]struct{}
	removedTrackerURLs   map[string][]string
	trackerRemovalAt     time.Time
	lastServerState      *qbt.ServerState
	appInfoCache         *AppInfo
	appInfoFetchedAt     time.Time
	mu                   sync.RWMutex
	serverStateMu        sync.RWMutex
	healthMu             sync.RWMutex
	appInfoMu            sync.RWMutex
	appInfoGroup         singleflight.Group
	peerSyncGroup        singleflight.Group
	preferencesCache     *qbt.AppPreferences
	preferencesFetchedAt time.Time
	preferencesMu        sync.RWMutex
	syncEventSink        SyncEventSink

	countsGen   atomic.Uint64
	countsCache atomic.Pointer[cachedInstanceCounts]
	sharedPaths atomic.Pointer[snapshotSharedPaths]

	fullList atomic.Pointer[qbt.SyncSnapshot]

	fullUpdate atomic.Bool

	completionMu      sync.Mutex
	completionState   map[string]bool
	completionNotify  TorrentCompletionHandler
	completionHandler TorrentCompletionHandler
	completionInit    bool
	addedMu           sync.Mutex
	addedState        map[string]struct{}
	addedHandler      TorrentAddedHandler
	addedInit         bool
	completionQueue   handlerQueue
	addedQueue        handlerQueue

	activeTaskCount      int
	activeTaskCountAt    time.Time
	activeTaskRefreshing bool
	activeTaskMu         sync.Mutex
}

func NewClientWithTimeout(instanceID int, instanceHost, username, password, apiKey string, basicUsername, basicPassword *string, tlsSkipVerify bool, loginTimeout, transportTimeout time.Duration) (*Client, error) {
	ctx, cancel := context.WithTimeout(context.Background(), loginTimeout)
	defer cancel()
	return newClient(ctx, instanceID, instanceHost, username, password, apiKey, basicUsername, basicPassword, tlsSkipVerify, transportTimeout)
}

func newClient(ctx context.Context, instanceID int, instanceHost, username, password, apiKey string, basicUsername, basicPassword *string, tlsSkipVerify bool, transportTimeout time.Duration) (*Client, error) {
	instanceHost, hostUser, hostPass := splitHostUserinfo(instanceHost)

	cfg := qbt.Config{
		Host:          instanceHost,
		Username:      username,
		Password:      password,
		APIKey:        apiKey,
		Timeout:       int(transportTimeout.Seconds()),
		TLSSkipVerify: tlsSkipVerify,
	}

	if basicUsername != nil && *basicUsername != "" {
		cfg.BasicUser = *basicUsername
		if basicPassword != nil {
			cfg.BasicPass = *basicPassword
		}
	} else if hostUser != "" || hostPass != "" {
		cfg.BasicUser = hostUser
		cfg.BasicPass = hostPass
	}

	qbtClient := qbt.NewClient(cfg)

	if err := qbtClient.LoginCtx(ctx); err != nil {
		return nil, fmt.Errorf("failed to connect to qBittorrent instance: %w", err)
	}

	client := &Client{
		api:             qbtClient,
		instanceID:      instanceID,
		lastHealthCheck: time.Now(),
		isHealthy:       true,
		optimisticUpdates: ttlcache.New[string, *OptimisticTorrentUpdate](
			ttlcache.SetDefaultTTL(30 * time.Second)),
		trackerExclusions: make(map[string]map[string]struct{}),
		peerSyncManager:   make(map[infohash.Hash]*peerSyncEntry),
		completionState:   make(map[string]bool),
		addedState:        make(map[string]struct{}),
	}

	if err := client.RefreshCapabilities(ctx); err != nil {
		if errors.Is(err, errInvalidWebAPIVersion) {
			client.updateHealthStatus(false)
			return nil, fmt.Errorf("failed to verify qBittorrent session: %w", err)
		}
		log.Warn().
			Err(err).
			Int("instanceID", instanceID).
			Str("host", instanceHost).
			Msg("Failed to refresh qBittorrent capabilities during client creation")
		client.updateHealthStatus(false)
	} else {
		client.updateHealthStatus(true)
	}

	syncOpts := qbt.DefaultSyncOptions()
	syncOpts.DynamicSync = true

	syncOpts.OnSyncUpdate = client.handleSyncUpdate

	syncOpts.OnError = client.handleSyncManagerError
	syncOpts.BeforeFullUpdate = client.beforeFullUpdate
	syncOpts.OnTorrentsLeftOut = client.handleTorrentsLeftOut

	client.syncManager = syncowner.New(qbtClient, syncOpts)
	client.syncManager.Trackers().SetUseIncludeTrackers(client.Supports(CapTrackerHealth))

	log.Debug().
		Int("instanceID", instanceID).
		Str("host", instanceHost).
		Str("webAPIVersion", client.GetWebAPIVersion()).
		Bool("tlsSkipVerify", tlsSkipVerify).
		Msg("qBittorrent client created successfully")

	return client, nil
}

func (c *Client) GetInstanceID() int {
	return c.instanceID
}

func (c *Client) HTTPClient() *http.Client {
	return c.api.GetHTTPClient()
}

func (c *Client) Login(ctx context.Context) error {
	return c.api.LoginCtx(ctx)
}

func (c *Client) GetLastHealthCheck() time.Time {
	c.healthMu.RLock()
	defer c.healthMu.RUnlock()
	return c.lastHealthCheck
}

func (c *Client) GetLastSyncUpdate() time.Time {
	syncManager := c.SyncOwner()
	if syncManager == nil {
		return time.Time{}
	}
	return syncManager.LastSuccessfulSyncTime()
}

func (c *Client) updateHealthStatus(healthy bool) {
	c.healthMu.Lock()
	defer c.healthMu.Unlock()

	c.isHealthy = healthy
	c.lastHealthCheck = time.Now()
}

func (c *Client) IsHealthy() bool {
	c.healthMu.RLock()
	defer c.healthMu.RUnlock()
	return c.isHealthy
}

type snapshotSharedPaths struct {
	snapshot  weak.Pointer[qbt.SyncSnapshot]
	byTorrent map[*qbt.Torrent]uint32
	numGroups int
	negSize   bool
}

func (c *Client) cachedSharedContentPaths(snapshot *qbt.SyncSnapshot) *snapshotSharedPaths {
	if c == nil || snapshot == nil {
		return nil
	}
	cached := c.sharedPaths.Load()
	if cached == nil || cached.snapshot.Value() != snapshot || cached.negSize {
		return nil
	}
	return cached
}

func (c *Client) sharedContentPaths(snapshot *qbt.SyncSnapshot) *snapshotSharedPaths {
	if c == nil || snapshot == nil {
		return nil
	}
	if cached := c.sharedPaths.Load(); cached != nil && cached.snapshot.Value() == snapshot {
		if cached.negSize {
			return nil
		}
		return cached
	}

	firstByPath := make(map[string]*qbt.Torrent, snapshot.Len())
	groupByPath := make(map[string]uint32)
	byTorrent := make(map[*qbt.Torrent]uint32)
	var nextGroup uint32
	negSize := false
	snapshot.Matching(func(t *qbt.Torrent) bool {
		if t.Size < 0 {
			negSize = true
		}
		if group, ok := groupByPath[t.ContentPath]; ok {
			byTorrent[t] = group
			return false
		}
		if first, seen := firstByPath[t.ContentPath]; seen {
			nextGroup++
			groupByPath[t.ContentPath] = nextGroup
			byTorrent[first] = nextGroup
			byTorrent[t] = nextGroup
			return false
		}
		firstByPath[t.ContentPath] = t
		return false
	})

	entry := &snapshotSharedPaths{
		snapshot:  weak.Make(snapshot),
		byTorrent: byTorrent,
		numGroups: int(nextGroup),
		negSize:   negSize,
	}
	c.sharedPaths.Store(entry)
	if negSize {
		return nil
	}
	return entry
}

func (c *Client) carrySharedPaths(prev, next *qbt.SyncSnapshot, changes qbt.MainDataChanges) {
	cached := c.sharedPaths.Load()
	if cached == nil {
		return
	}
	if prev == nil || next == nil || len(changes.TorrentsLeftOut) > 0 || cached.snapshot.Value() != prev {
		c.sharedPaths.Store(nil)
		return
	}
	if len(cached.byTorrent) > 0 && len(changes.Torrents) > 0 {
		prevIdx := NewHashIndex(prev)
		for _, rawHash := range changes.Torrents {
			hash, err := infohash.Parse(rawHash)
			if err != nil {
				c.sharedPaths.Store(nil)
				return
			}
			before, ok := prevIdx.Listed(hash)
			if !ok {
				c.sharedPaths.Store(nil)
				return
			}
			if _, shared := cached.byTorrent[before]; shared {
				c.sharedPaths.Store(nil)
				return
			}
		}
	}
	c.sharedPaths.Store(&snapshotSharedPaths{
		snapshot:  weak.Make(next),
		byTorrent: cached.byTorrent,
		numGroups: cached.numGroups,
		negSize:   cached.negSize,
	})
}

func (c *Client) handleSyncUpdate(update qbt.SyncUpdate) {
	full := c.fullUpdate.Swap(false)
	prev := c.fullList.Load()
	if len(update.Changes.TorrentsLeftOut) == 0 {
		c.fullList.Store(update.Snapshot)
	}
	c.prunePeerSyncManagers(update.Snapshot)
	if syncUpdateAffectsCounts(full, prev, update.Snapshot, update.Changes) {
		c.settleTrackerRemovals(full, prev, update)
		c.countsGen.Add(1)
		c.sharedPaths.Store(nil)
	} else {
		c.carrySharedPaths(prev, update.Snapshot, update.Changes)
	}
	c.updateHealthStatus(true)
	c.updateServerState(update.ServerState)
	c.handleCompletionUpdates(update)
	c.handleAddedUpdates(update)
	c.dispatchSyncUpdate(update)
	if !full && len(update.Changes.TorrentsRemoved) > 0 {
		c.dispatchTorrentsRemoved(update.Changes.TorrentsRemoved)
	}
}

func syncUpdateAffectsCounts(full bool, prev, next *qbt.SyncSnapshot, changes qbt.MainDataChanges) bool {
	if ServerStateOnly(changes) {
		return false
	}
	if full || prev == nil || next == nil {
		return true
	}
	if len(changes.TorrentsRemoved) > 0 || len(changes.TorrentsLeftOut) > 0 ||
		changes.Categories || changes.Tags || changes.Trackers {
		return true
	}
	if len(changes.Torrents) == 0 || prev.Len() != next.Len() {
		return true
	}

	prevIdx := NewHashIndex(prev)
	nextIdx := NewHashIndex(next)
	for _, rawHash := range changes.Torrents {
		hash, err := infohash.Parse(rawHash)
		if err != nil {
			return true
		}
		before, okBefore := prevIdx.Listed(hash)
		after, okAfter := nextIdx.Listed(hash)
		if !okBefore || !okAfter {
			return true
		}
		if torrentCountFieldsChanged(before, after) {
			return true
		}
	}
	return false
}

func torrentCountFieldsChanged(before, after *qbt.Torrent) bool {
	if before == after {
		return false
	}
	return before.Hash != after.Hash ||
		before.State != after.State ||
		before.Category != after.Category ||
		before.Tags != after.Tags ||
		before.Size != after.Size ||
		before.ContentPath != after.ContentPath ||
		before.Tracker != after.Tracker ||
		before.TrackersCount != after.TrackersCount
}

func (c *Client) handleSyncManagerError(err error) {
	if err == nil {
		return
	}

	if isContextStopped(err) {
		log.Debug().
			Err(err).
			Int("instanceID", c.instanceID).
			Msg("Sync manager context stopped, keeping client health unchanged")
		return
	}

	if IsDeadlineExpired(err) {
		log.Debug().
			Err(err).
			Int("instanceID", c.instanceID).
			Msg("Sync timed out against a slow instance, keeping client health unchanged")

		c.dispatchSyncError(err)
		return
	}

	c.updateHealthStatus(false)
	c.clearServerState()
	log.Warn().Err(err).Int("instanceID", c.instanceID).Msg("Sync manager error received, marking client as unhealthy")

	c.dispatchSyncError(err)
}

func (c *Client) handleTorrentsLeftOut(hashes []string) {
	log.Warn().
		Int("instanceID", c.instanceID).
		Int("torrents", len(hashes)).
		Msg("qBittorrent sent new torrents with missing fields, waiting for the next full sync update")
}

func isContextStopped(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.Canceled) {
		return true
	}

	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "context canceled")
}

func IsDeadlineExpired(err error) bool {
	if err == nil {
		return false
	}

	var retryErr retry.Error
	if errors.As(err, &retryErr) {
		for _, r := range slices.Backward(retryErr) {
			if r != nil {
				err = r
				break
			}
		}
	}

	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}

	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "context deadline exceeded") ||
		strings.Contains(msg, "client.timeout exceeded")
}

func (c *Client) SetSyncEventSink(sink SyncEventSink) {
	c.mu.Lock()
	c.syncEventSink = sink
	c.mu.Unlock()
}

func truncateWebAPIVersion(s string) string {
	const maxLen = 64
	s = strings.Join(strings.Fields(s), " ")
	if len(s) <= maxLen {
		return s
	}
	return strings.ToValidUTF8(s[:maxLen], "") + "..."
}

func (c *Client) RefreshCapabilities(ctx context.Context) error {
	version, err := c.fetchWebAPIVersion(ctx)
	if IsDeadlineExpired(err) || isContextStopped(err) {
		return err
	}

	previous := c.setVersion(version)
	if previous != nil && version != nil && !previous.Equal(version) {
		log.Info().
			Int("instanceID", c.instanceID).
			Str("previousVersion", previous.Original()).
			Str("newVersion", version.Original()).
			Msg("qBittorrent version changed, refreshed capabilities")
	}

	return err
}

func (c *Client) setVersion(version *semver.Version) *semver.Version {
	c.mu.Lock()
	previous := c.version
	c.version = version
	c.mu.Unlock()

	if tm := c.trackerManager(); tm != nil {
		tm.SetUseIncludeTrackers(versionSupports(version, CapTrackerHealth))
	}
	return previous
}

func (c *Client) fetchWebAPIVersion(ctx context.Context) (*semver.Version, error) {
	raw, err := c.api.GetWebAPIVersionCtx(ctx)
	if err != nil {
		return nil, err
	}

	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, fmt.Errorf("%w: response body is empty", errInvalidWebAPIVersion)
	}
	version, err := semver.NewVersion(raw)
	if err != nil {
		return nil, fmt.Errorf("%w %q: %w", errInvalidWebAPIVersion, truncateWebAPIVersion(raw), err)
	}
	return version, nil
}

func (c *Client) beforeFullUpdate(ctx context.Context, update *qbt.MainData) error {
	c.fullUpdate.Store(true)
	return c.refreshCapabilitiesBeforeFullUpdate(ctx, update)
}

func (c *Client) refreshCapabilitiesBeforeFullUpdate(ctx context.Context, _ *qbt.MainData) error {
	err := c.RefreshCapabilities(ctx)
	if err == nil || isContextStopped(err) {
		return nil
	}
	if IsDeadlineExpired(err) {
		c.setVersion(nil)
	}
	log.Warn().Err(err).Int("instanceID", c.instanceID).Msg("Failed to read the qBittorrent version on a full sync update")
	return nil
}

func (c *Client) EnsureCapabilities(ctx context.Context) error {
	if c.GetWebAPIVersion() != "" {
		return nil
	}
	return c.RefreshCapabilities(ctx)
}

func (c *Client) VersionKnown() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.version != nil
}

func (c *Client) Supports(capability Capability) bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return versionSupports(c.version, capability)
}

func (c *Client) updateServerState(state qbt.ServerState) {
	c.serverStateMu.Lock()
	defer c.serverStateMu.Unlock()

	if state == (qbt.ServerState{}) {
		c.lastServerState = nil
		return
	}

	c.lastServerState = &state
}

func (c *Client) clearServerState() {
	c.serverStateMu.Lock()
	defer c.serverStateMu.Unlock()

	c.lastServerState = nil
}

func (c *Client) GetCachedServerState() *qbt.ServerState {
	c.serverStateMu.RLock()
	defer c.serverStateMu.RUnlock()

	if c.lastServerState == nil {
		return nil
	}

	stateCopy := *c.lastServerState
	return &stateCopy
}

func (c *Client) hasAnyTorrent(hashes []infohash.Hash) bool {
	syncManager := c.SyncOwner()
	if syncManager == nil {
		return false
	}
	return slices.ContainsFunc(snapshotIndex(syncManager.Snapshot()).Torrents(hashes), func(t *qbt.Torrent) bool { return t != nil })
}

func (c *Client) getTorrentsByHashes(hashes []infohash.Hash) []*qbt.Torrent {
	syncManager := c.SyncOwner()
	if syncManager == nil {
		return nil
	}
	return foundTorrents(snapshotIndex(syncManager.Snapshot()).Torrents(hashes))
}

func (c *Client) getTorrentsByHashesUnchecked(hashes []infohash.Hash) []*qbt.Torrent {
	syncManager := c.SyncOwner()
	if syncManager == nil {
		return nil
	}
	return foundTorrents(snapshotIndex(syncManager.SnapshotUnchecked()).Torrents(hashes))
}

func (c *Client) HealthCheck(ctx context.Context) error {
	if c.GetWebAPIVersion() != "" && c.IsHealthy() && time.Since(c.GetLastHealthCheck()) < minHealthCheckInterval {
		return nil
	}

	if err := c.RefreshCapabilities(ctx); err != nil {
		if !IsDeadlineExpired(err) {
			c.updateHealthStatus(false)
		}
		return errors.Wrap(err, "health check failed")
	}

	c.updateHealthStatus(true)
	return nil
}

func (c *Client) GetWebAPIVersion() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.version == nil {
		return ""
	}
	return c.version.Original()
}

func (c *Client) SyncOwner() *syncowner.Owner {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.syncManager
}

func (c *Client) trackerManager() *qbt.TrackerManager {
	syncManager := c.SyncOwner()
	if syncManager == nil {
		return nil
	}
	return syncManager.Trackers()
}

func (c *Client) invalidateTrackerCache(hashes ...string) {
	if tm := c.trackerManager(); tm != nil {
		tm.Invalidate(hashes...)
	}
}

func (c *Client) getSyncEventSink() SyncEventSink {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.syncEventSink
}

func (c *Client) dispatchSyncUpdate(update qbt.SyncUpdate) {
	if sink := c.getSyncEventSink(); sink != nil {
		sink.HandleSyncUpdate(c.instanceID, update)
	}
}

func (c *Client) dispatchTorrentsRemoved(hashes []string) {
	if sink, ok := c.getSyncEventSink().(TorrentRemovalSink); ok {
		sink.HandleTorrentsRemoved(c.instanceID, hashes)
	}
}

func (c *Client) dispatchSyncError(err error) {
	if err == nil {
		return
	}

	if sink := c.getSyncEventSink(); sink != nil {
		sink.HandleSyncError(c.instanceID, err)
	}
}

func (c *Client) SetTorrentCompletionHandler(notify, handler TorrentCompletionHandler) {
	c.completionMu.Lock()
	c.completionNotify = notify
	c.completionHandler = handler
	if c.completionState == nil {
		c.completionState = make(map[string]bool)
	}
	c.completionMu.Unlock()
}

func (c *Client) SetTorrentAddedHandler(handler TorrentAddedHandler) {
	c.addedMu.Lock()
	c.addedHandler = handler
	if c.addedState == nil {
		c.addedState = make(map[string]struct{})
	}
	c.addedMu.Unlock()
}

func (c *Client) StartSyncManager(ctx context.Context) error {
	c.mu.RLock()
	syncManager := c.syncManager
	c.mu.RUnlock()

	if syncManager == nil {
		return errors.New("sync manager not initialized")
	}

	return syncManager.Sync(ctx)
}

const torrentAddedGraceWindow = 60 * time.Second

const handlerQueueWorkers = 16

type handlerQueue struct {
	mu      sync.Mutex
	pending []func()
	workers int
}

func (q *handlerQueue) push(fns ...func()) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.pending = append(q.pending, fns...)
	for range min(len(fns), handlerQueueWorkers-q.workers) {
		q.workers++
		go q.run()
	}
}

func (q *handlerQueue) run() {
	for {
		q.mu.Lock()
		if len(q.pending) == 0 {
			q.workers--
			q.mu.Unlock()
			return
		}
		fn := q.pending[0]
		q.pending[0] = nil
		q.pending = q.pending[1:]
		q.mu.Unlock()
		fn()
	}
}

func (c *Client) handleCompletionUpdates(update qbt.SyncUpdate) {
	c.completionMu.Lock()
	if c.completionState == nil {
		c.completionState = make(map[string]bool)
	}

	notify := c.completionNotify
	handler := c.completionHandler

	for _, hash := range update.Changes.TorrentsRemoved {
		delete(c.completionState, hash)
	}

	if !c.completionInit {
		if update.Snapshot.Len() == 0 {
			c.completionMu.Unlock()
			return
		}
		for _, torrent := range update.Snapshot.Torrents() {
			if isCheckingState(torrent.State) || isStoppedOrErrorState(torrent.State) {
				c.completionState[torrent.Hash] = hasCompletionStamp(torrent)
			} else {
				c.completionState[torrent.Hash] = isTorrentComplete(torrent)
			}
		}
		c.completionInit = true
		c.completionMu.Unlock()
		return
	}

	ready := make([]qbt.Torrent, 0)
	for _, torrent := range snapshotIndex(update.Snapshot).Torrents(infohash.ParseAll(update.Changes.Torrents)) {
		if torrent == nil {
			continue
		}
		hash := torrent.Hash
		if isCheckingState(torrent.State) {
			continue
		}
		isComplete := isTorrentComplete(torrent)
		if !isComplete && isStoppedOrErrorState(torrent.State) {
			continue
		}
		alreadyHandled := c.completionState[hash]
		c.completionState[hash] = isComplete

		if !alreadyHandled && isComplete {
			ready = append(ready, *torrent)
		}
	}
	c.completionMu.Unlock()

	if notify != nil {
		for _, torrent := range ready {
			notify(context.Background(), c.instanceID, torrent)
		}
	}
	if handler == nil || len(ready) == 0 {
		return
	}

	calls := make([]func(), 0, len(ready))
	for _, torrent := range ready {
		calls = append(calls, func() { handler(context.Background(), c.instanceID, torrent) })
	}
	c.completionQueue.push(calls...)
}

func (c *Client) handleAddedUpdates(update qbt.SyncUpdate) {
	c.addedMu.Lock()
	if c.addedState == nil {
		c.addedState = make(map[string]struct{})
	}

	handler := c.addedHandler

	for _, hash := range update.Changes.TorrentsRemoved {
		delete(c.addedState, hash)
	}

	if !c.addedInit {
		if update.Snapshot.Len() == 0 {
			c.addedMu.Unlock()
			return
		}
		for _, torrent := range update.Snapshot.Torrents() {
			c.addedState[torrent.Hash] = struct{}{}
		}
		c.addedInit = true
		c.addedMu.Unlock()
		return
	}

	ready := make([]*qbt.Torrent, 0)
	for _, torrent := range snapshotIndex(update.Snapshot).Torrents(infohash.ParseAll(update.Changes.Torrents)) {
		if torrent == nil {
			continue
		}
		if _, ok := c.addedState[torrent.Hash]; ok {
			continue
		}
		c.addedState[torrent.Hash] = struct{}{}
		ready = append(ready, torrent)
	}
	c.addedMu.Unlock()

	if handler == nil || len(ready) == 0 {
		return
	}

	now := time.Now()
	ready = slices.DeleteFunc(ready, func(torrent *qbt.Torrent) bool {
		return torrent.AddedOn > 0 && now.Sub(time.Unix(torrent.AddedOn, 0)) > torrentAddedGraceWindow
	})
	if len(ready) == 0 {
		return
	}
	c.addedQueue.push(func() { handler(context.Background(), c.instanceID, ready) })
}

func NormalizeCompletionTimestamp(ts int64) int64 {
	if ts > 86400 && ts != math.MaxUint32 {
		return ts
	}
	return 0
}

func hasCompletionStamp(t *qbt.Torrent) bool {
	return NormalizeCompletionTimestamp(t.CompletionOn) > 0
}

func isTorrentComplete(t *qbt.Torrent) bool {
	if t == nil {
		return false
	}

	return hasCompletionStamp(t) && t.AmountLeft <= 0
}

func isCheckingState(state qbt.TorrentState) bool {
	return state == qbt.TorrentStateCheckingDl ||
		state == qbt.TorrentStateCheckingUp ||
		state == qbt.TorrentStateCheckingResumeData ||
		state == qbt.TorrentStateMoving
}

func isStoppedOrErrorState(state qbt.TorrentState) bool {
	return state == qbt.TorrentStatePausedDl ||
		state == qbt.TorrentStatePausedUp ||
		state == qbt.TorrentStateStoppedDl ||
		state == qbt.TorrentStateStoppedUp ||
		state == qbt.TorrentStateMissingFiles ||
		state == qbt.TorrentStateError
}

const peerSyncFetchTimeout = 30 * time.Second

func (c *Client) SyncPeers(ctx context.Context, hash infohash.Hash) (*qbt.TorrentPeersResponse, error) {
	peerSync := c.GetOrCreatePeerSyncManager(hash)

	ch := c.peerSyncGroup.DoChan(hash.String(), func() (any, error) {
		fetchCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), peerSyncFetchTimeout)
		defer cancel()

		if err := peerSync.Sync(fetchCtx); err != nil {
			return nil, err
		}
		return peerSync.GetPeers(), nil
	})

	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case result := <-ch:
		if result.Err != nil {
			return nil, result.Err
		}
		return result.Val.(*qbt.TorrentPeersResponse), nil
	}
}

func (c *Client) GetOrCreatePeerSyncManager(hash infohash.Hash) *qbt.PeerSyncManager {
	c.mu.Lock()
	defer c.mu.Unlock()

	if entry, exists := c.peerSyncManager[hash]; exists {
		entry.lastUsed = time.Now()
		entry.timer.Reset(peerSyncIdleTimeout)
		return entry.manager
	}

	peerSyncOpts := qbt.DefaultPeerSyncOptions()
	peerSyncOpts.AutoSync = false
	entry := &peerSyncEntry{
		manager:  c.api.NewPeerSyncManager(hash.String(), peerSyncOpts),
		lastUsed: time.Now(),
	}
	entry.timer = time.AfterFunc(peerSyncIdleTimeout, func() {
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.peerSyncManager[hash] == entry && time.Since(entry.lastUsed) >= peerSyncIdleTimeout {
			delete(c.peerSyncManager, hash)
		}
	})
	c.peerSyncManager[hash] = entry

	return entry.manager
}

func (c *Client) prunePeerSyncManagers(snapshot *qbt.SyncSnapshot) {
	c.mu.Lock()
	defer c.mu.Unlock()
	hashes := slices.Collect(maps.Keys(c.peerSyncManager))
	for i, torrent := range snapshotIndex(snapshot).Torrents(hashes) {
		if torrent == nil {
			c.peerSyncManager[hashes[i]].timer.Stop()
			delete(c.peerSyncManager, hashes[i])
		}
	}
}

func (c *Client) applyOptimisticCacheUpdate(hashes []infohash.Hash, action string, _ map[string]any) {
	now := time.Now()
	var snapshot *qbt.SyncSnapshot
	if syncManager := c.SyncOwner(); syncManager != nil {
		snapshot = syncManager.Snapshot()
	}

	for i, torrent := range snapshotIndex(snapshot).Torrents(hashes) {
		if hashes[i].IsZero() {
			continue
		}
		hash := hashes[i].String()
		var originalState qbt.TorrentState
		var progress float64

		if torrent != nil {
			hash = torrent.Hash
			originalState = torrent.State
			progress = torrent.Progress
		}

		state := getTargetState(action, progress)
		if state != "" && state != originalState {
			c.optimisticUpdates.Set(hash, &OptimisticTorrentUpdate{
				State:         state,
				OriginalState: originalState,
				UpdatedAt:     now,
				Action:        action,
			}, 30*time.Second)
			log.Trace().Int("instanceID", c.instanceID).Str("hash", hash).Str("action", action).Msg("Created optimistic update for " + action)
		}
	}

	log.Debug().Int("instanceID", c.instanceID).Str("action", action).Int("hashCount", len(hashes)).Msg("Completed optimistic cache update")
}

func (c *Client) recordTrackerRemovals(urls, hashes []string) map[string][]string {
	c.mu.Lock()
	defer c.mu.Unlock()
	removed := maps.Clone(c.removedTrackerURLs)
	if removed == nil {
		removed = make(map[string][]string, len(hashes))
	}
	for _, hash := range hashes {
		removed[hash] = append(slices.Clip(removed[hash]), urls...)
	}
	c.removedTrackerURLs = removed
	c.trackerRemovalAt = time.Now()
	c.countsGen.Add(1)
	return removed
}

func (c *Client) settleTrackerRemovals(full bool, prev *qbt.SyncSnapshot, update qbt.SyncUpdate) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.removedTrackerURLs) == 0 {
		return
	}
	if c.syncManager != nil && !c.syncManager.LastSyncStart().After(c.trackerRemovalAt) {
		c.trackerRemovalAt = time.Now()
		return
	}
	next := update.Snapshot
	if full || prev == nil || next == nil {
		c.removedTrackerURLs = nil
		return
	}

	fresh := update.Changes.Trackers && c.syncManager != nil
	prevIdx, nextIdx := NewHashIndex(prev), NewHashIndex(next)
	var pending map[string][]string
	for rawHash, urls := range c.removedTrackerURLs {
		hash, err := infohash.Parse(rawHash)
		if err != nil {
			continue
		}
		before, okBefore := prevIdx.Listed(hash)
		after, okAfter := nextIdx.Listed(hash)
		if !okBefore || !okAfter || before.Tracker != after.Tracker || before.TrackersCount != after.TrackersCount {
			continue
		}
		if fresh {
			urls = slices.DeleteFunc(slices.Clone(urls), func(url string) bool {
				return slices.Contains(update.Trackers[url], rawHash)
			})
			if len(urls) == 0 {
				continue
			}
		}
		if pending == nil {
			pending = make(map[string][]string)
		}
		pending[rawHash] = urls
	}
	c.removedTrackerURLs = pending
}

func (c *Client) addTrackerExclusions(domain string, hashes []string) {
	if domain == "" || len(hashes) == 0 {
		return
	}

	c.mu.Lock()
	defer c.countsGen.Add(1)
	defer c.mu.Unlock()

	set, ok := c.trackerExclusions[domain]
	if !ok {
		set = make(map[string]struct{})
		c.trackerExclusions[domain] = set
	}

	for _, hash := range hashes {
		if hash == "" {
			continue
		}
		set[hash] = struct{}{}
	}
}

func (c *Client) removeTrackerExclusions(domain string, hashes []string) {
	if domain == "" {
		return
	}

	c.mu.Lock()
	defer c.countsGen.Add(1)
	defer c.mu.Unlock()

	if len(hashes) == 0 {
		delete(c.trackerExclusions, domain)
		return
	}

	set, ok := c.trackerExclusions[domain]
	if !ok {
		return
	}

	for _, hash := range hashes {
		delete(set, hash)
	}

	if len(set) == 0 {
		delete(c.trackerExclusions, domain)
	}
}

func (c *Client) trackerExclusionSnapshot() (map[string]map[string]struct{}, map[string][]string) {
	c.mu.RLock()
	defer c.mu.RUnlock()

	if len(c.trackerExclusions) == 0 {
		return nil, c.removedTrackerURLs
	}

	copyMap := make(map[string]map[string]struct{}, len(c.trackerExclusions))
	for domain, hashes := range c.trackerExclusions {
		copyMap[domain] = maps.Clone(hashes)
	}
	return copyMap, c.removedTrackerURLs
}

func (c *Client) clearTrackerExclusions(domains []string) {
	if len(domains) == 0 {
		return
	}

	c.mu.Lock()
	defer c.countsGen.Add(1)
	defer c.mu.Unlock()

	for _, domain := range domains {
		delete(c.trackerExclusions, domain)
	}
}

func (c *Client) getOptimisticUpdates() map[string]*OptimisticTorrentUpdate {
	return maps.Collect(c.optimisticUpdates.All())
}

func (c *Client) clearOptimisticUpdate(hash string) {
	c.optimisticUpdates.Delete(hash)
	log.Trace().Int("instanceID", c.instanceID).Str("hash", hash).Msg("Cleared optimistic update")
}

func getTargetState(action string, progress float64) qbt.TorrentState {
	switch action {
	case "resume":
		if progress == 1.0 {
			return qbt.TorrentStateQueuedUp
		}
		return qbt.TorrentStateQueuedDl
	case "force_resume":
		if progress == 1.0 {
			return qbt.TorrentStateForcedUp
		}
		return qbt.TorrentStateForcedDl
	case "pause":
		if progress == 1.0 {
			return qbt.TorrentStatePausedUp
		}
		return qbt.TorrentStatePausedDl
	case "recheck":
		if progress == 1.0 {
			return qbt.TorrentStateCheckingUp
		}
		return qbt.TorrentStateCheckingDl
	default:
		return ""
	}
}

func (c *Client) torrentIDs(hashes []string) []string {
	ids := slices.Clone(hashes)
	syncManager := c.SyncOwner()
	if syncManager == nil {
		return ids
	}
	for i, torrent := range snapshotIndex(syncManager.Snapshot()).Torrents(infohash.ParseAll(hashes)) {
		if torrent != nil {
			ids[i] = torrent.Hash
		}
	}
	return ids
}
