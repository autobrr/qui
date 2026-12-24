// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseedroute"
)

const (
	clientCheckTimeout = 30 * time.Second
	clientCheckGap     = 2 * time.Minute
	sourcePassGap      = time.Second
)

type SearchSourceState string

const (
	SearchSourcePending     SearchSourceState = "pending"
	SearchSourceSearching   SearchSourceState = "searching"
	SearchSourceCompleted   SearchSourceState = "completed"
	SearchSourceNothingDue  SearchSourceState = "nothing_due"
	SearchSourceNoMatches   SearchSourceState = "no_matches"
	SearchSourceUnavailable SearchSourceState = "unavailable"
	SearchSourceInterrupted SearchSourceState = "interrupted"
	SearchSourceDisabled    SearchSourceState = "disabled"
	SearchSourceStopped     SearchSourceState = "stopped"
)

func (state SearchSourceState) finished() bool {
	return state == SearchSourceCompleted || state == SearchSourceNothingDue || state == SearchSourceNoMatches
}

func (status *SearchSourceStatus) outage() string {
	var happened string
	switch status.State {
	case SearchSourceUnavailable:
		happened = "was not searched"
	case SearchSourceInterrupted:
		happened = "was interrupted"
	default:
		return ""
	}
	if status.UnavailableInstanceID != status.InstanceID {
		happened += " because " + status.UnavailableInstanceName + " is unavailable"
	}
	return status.InstanceName + " " + happened + ": " + status.UnavailableCause
}

type NoSearchSourceError struct {
	Sources []SearchSourceStatus
}

func (e *NoSearchSourceError) Error() string {
	reasons := make([]string, 0, len(e.Sources))
	for i := range e.Sources {
		reasons = append(reasons, cmp.Or(e.Sources[i].outage(), e.Sources[i].InstanceName+" is turned off in qui"))
	}
	return "no selected instance can be searched: " + strings.Join(reasons, "; ")
}

func (e *NoSearchSourceError) Unwrap() error { return ErrInvalidRequest }

type neededClient struct {
	instance *models.Instance
	lists    bool
}

type clientKey struct {
	instanceID int
	lists      bool
}

func (c neededClient) key() clientKey { return clientKey{c.instance.ID, c.lists} }

type clientOutage struct {
	err     error
	retryAt time.Time
	probe   chan error
}

type clientChecks struct {
	check func(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error
	gap   time.Duration
	down  map[clientKey]*clientOutage

	passedAt time.Time
}

func (c *clientChecks) passDue() bool {
	if time.Since(c.passedAt) < min(c.gap, sourcePassGap) {
		return false
	}
	c.passedAt = time.Now()
	return true
}

func (s *Service) newClientChecks() *clientChecks {
	return &clientChecks{
		check: func(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error {
			return s.placement.crossSeedRoutes.CheckReachable(ctx, client.instance, client.lists, freshness)
		},
		gap:  cmp.Or(s.clientCheckGap, clientCheckGap),
		down: map[clientKey]*clientOutage{},
	}
}

func (c *clientChecks) start(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) chan error {
	answer := make(chan error, 1)
	go func() {
		checkCtx, cancel := context.WithTimeout(ctx, clientCheckTimeout)
		defer cancel()
		answer <- c.check(checkCtx, client, freshness)
	}()
	return answer
}

func (c *clientChecks) record(key clientKey, err error) {
	if err == nil {
		delete(c.down, key)
		return
	}
	if last, down := c.down[key]; down && errors.Is(err, qbittorrent.ErrInstanceInBackoff) {
		err = last.err
	}
	c.down[key] = &clientOutage{err: err, retryAt: time.Now().Add(c.gap)}
}

func (c *clientChecks) askAll(ctx context.Context, clients []neededClient) {
	answers := map[clientKey]chan error{}
	for _, client := range clients {
		if _, asked := answers[client.key()]; !asked {
			answers[client.key()] = c.start(ctx, client, qbittorrent.TorrentsFresh())
		}
	}
	for key, answer := range answers {
		c.record(key, <-answer)
	}
}

func (c *clientChecks) ask(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error {
	key := client.key()
	outage, down := c.down[key]
	if !down {
		err := <-c.start(ctx, client, freshness)
		c.record(key, err)
		return err
	}
	if outage.probe == nil && time.Until(outage.retryAt) <= 0 {
		outage.probe = c.start(ctx, client, qbittorrent.TorrentsFresh())
	}
	select {
	case err := <-outage.probe:
		c.record(key, err)
	default:
	}
	if outage, down = c.down[key]; down {
		return outage.err
	}
	return nil
}

func (c *clientChecks) awaitRecovery(ctx context.Context) bool {
	if c == nil {
		return false
	}
	recovered := false
	for key, outage := range c.down {
		if outage.probe == nil {
			continue
		}
		select {
		case err := <-outage.probe:
			c.record(key, err)
			if err == nil {
				recovered, c.passedAt = true, time.Time{}
			}
		case <-ctx.Done():
			return false
		}
	}
	return recovered
}

type sourceNeeds struct {
	source    *models.Instance
	crossSeed *models.Instance
	route     *models.CrossSeedRoute
	clients   []neededClient
}

func (s *placement) needsOf(ctx context.Context, sourceID int) (sourceNeeds, error) {
	source, err := s.instanceStore.Get(ctx, sourceID)
	if err != nil {
		return sourceNeeds{}, fmt.Errorf("load instance: %w", err)
	}
	needs := sourceNeeds{source: source}
	if !source.IsActive || s.crossSeedRoutes == nil {
		return needs, nil
	}
	needs.clients = append(needs.clients, neededClient{instance: source})
	route, saved, err := s.savedRouteOf(ctx, sourceID)
	if err != nil {
		return sourceNeeds{}, fmt.Errorf("read cross-seed route: %w", err)
	}
	if route != nil {
		needs.route, needs.crossSeed = saved, route.crossSeed
		needs.clients = append(needs.clients, neededClient{instance: route.crossSeed, lists: true})
	}
	linked, err := s.crossSeedRoutes.EnabledSources(ctx, route.receiverOf(sourceID))
	if err != nil {
		return sourceNeeds{}, err
	}
	for _, instance := range linked {
		if instance.ID != sourceID {
			needs.clients = append(needs.clients, neededClient{instance: instance})
		}
	}
	return needs, nil
}

type sourceBlocker struct {
	instanceID   int
	instanceName string
	disabled     bool
	cause        string
}

func blockedBy(instance *models.Instance, err error) *sourceBlocker {
	cause := strings.TrimPrefix(err.Error(), crossseedroute.ErrUnavailable.Error()+": ")
	cause = strings.TrimPrefix(cause, instance.Name+": ")
	if qbittorrent.IsDeadlineExpired(err) {
		cause = "qBittorrent did not answer in time"
	}
	return &sourceBlocker{instanceID: instance.ID, instanceName: instance.Name, cause: cause}
}

func (s *Service) blockerOf(ctx context.Context, clients *clientChecks, source *searchSource) *sourceBlocker {
	freshness := qbittorrent.TorrentsByAge(clients.gap)
	if source.suspect {
		freshness, source.suspect = qbittorrent.TorrentsFresh(), false
	}
	needs, err := s.placement.needsOf(ctx, source.instanceID)
	if err != nil {
		return blockedBy(&models.Instance{ID: source.instanceID, Name: source.status.InstanceName}, err)
	}
	s.searchMu.Lock()
	source.status.CrossSeedInstanceID, source.status.CrossSeedInstanceName = 0, ""
	if needs.crossSeed != nil {
		source.status.CrossSeedInstanceID, source.status.CrossSeedInstanceName = needs.crossSeed.ID, needs.crossSeed.Name
	}
	s.searchMu.Unlock()
	if !needs.source.IsActive {
		return &sourceBlocker{instanceID: needs.source.ID, instanceName: needs.source.Name, disabled: true}
	}
	for _, client := range needs.clients {
		if err := clients.ask(ctx, client, freshness); err != nil {
			return blockedBy(client.instance, err)
		}
	}
	if needs.route == nil {
		return nil
	}
	checkCtx, cancel := context.WithTimeout(ctx, clientCheckTimeout)
	defer cancel()
	err = s.placement.crossSeedRoutes.Check(checkCtx, needs.route)
	switch {
	case err == nil:
		return nil
	case errors.Is(err, crossseedroute.ErrUnavailable):
		return blockedBy(needs.crossSeed, errors.Unwrap(err))
	default:
		return blockedBy(needs.source, err)
	}
}

func (opts *SearchRunOptions) newSources() []*searchSource {
	ids := opts.instances()
	sources := make([]*searchSource, 0, len(ids))
	for _, id := range ids {
		sources = append(sources, &searchSource{
			instanceID: id,
			status:     SearchSourceStatus{InstanceID: id, InstanceName: opts.instanceNames[id], State: SearchSourcePending},
		})
	}
	return sources
}

func (s *Service) checkSourcesBeforeStart(ctx context.Context, opts *SearchRunOptions) ([]*searchSource, *clientChecks, error) {
	if !opts.combined() {
		return nil, nil, nil
	}
	if s.searchRunActive() {
		return nil, nil, ErrSearchRunActive
	}
	sources, clients := opts.newSources(), s.newClientChecks()
	var needed []neededClient
	for _, source := range sources {
		if needs, err := s.placement.needsOf(ctx, source.instanceID); err == nil {
			needed = append(needed, needs.clients...)
		}
	}
	clients.askAll(ctx, needed)

	refused := &NoSearchSourceError{}
	for _, source := range sources {
		s.noteBlocker(source, s.blockerOf(ctx, clients, source))
		if source.blocked {
			refused.Sources = append(refused.Sources, source.status)
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	if len(refused.Sources) == len(sources) {
		return nil, nil, refused
	}
	return sources, clients, nil
}

func (s *Service) checkSources(ctx context.Context, state *searchRunState) error {
	if !state.opts.combined() {
		return nil
	}
	due := state.clients.passDue()
	for _, source := range state.sources {
		if !due && !source.suspect {
			continue
		}
		if source.loaded && !source.suspect && !source.hasWork() {
			s.searchMu.Lock()
			if source.status.State == SearchSourceSearching {
				source.status.State = SearchSourceCompleted
			}
			s.searchMu.Unlock()
			continue
		}
		if err := s.checkSource(ctx, state, source); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) checkSource(ctx context.Context, state *searchRunState, source *searchSource) error {
	blocker := s.blockerOf(ctx, state.clients, source)
	if err := ctx.Err(); err != nil {
		return err
	}
	recovered := blocker == nil && source.blocked
	if blocker == nil && !source.loaded {
		err := s.loadSource(ctx, state, source)
		switch {
		case ctx.Err() != nil:
			return ctx.Err()
		case errors.Is(err, errListTorrents):
			client := neededClient{instance: &models.Instance{ID: source.instanceID, Name: source.status.InstanceName}}
			state.clients.record(client.key(), err)
			blocker = blockedBy(client.instance, err)
		case err != nil:
			return err
		}
	}
	s.noteBlocker(source, blocker)
	if recovered && !source.blocked && state.queue == models.LibraryScanRepeats && source.index < source.firstSearches {
		state.openQueue(models.LibraryScanFirstSearches)
	}
	return nil
}

func (s *Service) noteBlocker(source *searchSource, blocker *sourceBlocker) {
	wasBlocked := source.blocked
	source.blocked = blocker != nil
	s.searchMu.Lock()
	status := &source.status
	switch {
	case blocker == nil && source.loaded:
		status.State = source.workState()
	case blocker == nil:
		status.State = SearchSourcePending
	case blocker.disabled:
		status.State = SearchSourceDisabled
	case source.loaded:
		status.State = SearchSourceInterrupted
	default:
		status.State = SearchSourceUnavailable
	}
	if blocker != nil && !blocker.disabled {
		status.UnavailableInstanceID, status.UnavailableInstanceName, status.UnavailableCause = blocker.instanceID, blocker.instanceName, blocker.cause
	}
	s.searchMu.Unlock()

	switch {
	case blocker == nil && wasBlocked:
		log.Info().Int("instanceID", source.instanceID).Msg("[CROSSSEED-SEARCH] The Library Scan searches this instance again")
	case blocker != nil && !wasBlocked && !blocker.disabled:
		log.Warn().
			Int("instanceID", source.instanceID).
			Int("unavailableInstanceID", blocker.instanceID).
			Str("cause", blocker.cause).
			Msg("[CROSSSEED-SEARCH] The Library Scan goes on without this instance")
	}
}

func (source *searchSource) hasWork() bool {
	return len(source.movedToRepeats) > 0 || slices.ContainsFunc(source.queue[source.index:], func(torrent *qbt.Torrent) bool {
		return !source.skipCache[torrent.Hash]
	})
}

func (source *searchSource) workState() SearchSourceState {
	switch {
	case source.status.TotalTorrents > 0 && source.hasWork():
		return SearchSourceSearching
	case source.status.TotalTorrents > 0:
		return SearchSourceCompleted
	case source.matched:
		return SearchSourceNothingDue
	default:
		return SearchSourceNoMatches
	}
}

func (s *Service) deferCandidate(ctx context.Context, state *searchRunState, candidate searchCandidate, suspect bool) bool {
	if !state.opts.combined() {
		return false
	}
	source := candidate.source
	source.suspect = source.suspect || suspect
	source.index--
	if err := s.checkSource(ctx, state, source); err != nil || !source.blocked {
		source.index++
		return false
	}
	s.searchMu.Lock()
	state.run.Processed--
	source.status.Processed--
	s.searchMu.Unlock()
	return true
}

func (state *searchRunState) closeSources(canceled bool) {
	if !state.opts.combined() {
		return
	}
	for _, source := range state.sources {
		status := &source.status
		if !source.blocked && !status.State.finished() {
			status.State = SearchSourceCompleted
			searching := state.currentCandidate != nil && state.currentCandidate.InstanceID == source.instanceID
			if (canceled || state.lastError != nil) && (searching || !source.loaded || source.hasWork()) {
				status.State = SearchSourceStopped
			}
		}
		if outage := status.outage(); outage != "" {
			addRunError(state.run, outage)
		}
	}
	if state.run.Status != models.CrossSeedSearchRunStatusSuccess ||
		slices.ContainsFunc(state.sources, func(source *searchSource) bool { return source.status.State.finished() }) {
		return
	}
	state.run.Status = models.CrossSeedSearchRunStatusFailed
	if state.run.ErrorMessage == nil {
		addRunError(state.run, "every selected instance was turned off in qui")
	}
}
