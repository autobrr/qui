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

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseedroute"
)

func sourceOutage(status *models.SearchRunSource) string {
	var happened string
	switch status.State {
	case models.SearchSourceUnavailable:
		happened = "was not searched"
	case models.SearchSourceInterrupted:
		happened = "was interrupted"
	default:
		return ""
	}
	if status.UnavailableInstanceID != status.InstanceID {
		happened += " because " + status.UnavailableInstanceName + " is unavailable"
	}
	return status.InstanceName + " " + happened + ": " + status.UnavailableCause
}

func (source *searchSource) setOutage(blocker *sourceBlocker) {
	status := &source.status
	if blocker.backoff && status.UnavailableInstanceID == blocker.instanceID {
		return
	}
	status.UnavailableInstanceID, status.UnavailableInstanceName, status.UnavailableCause = blocker.instanceID, blocker.instanceName, blocker.cause
}

type NoSearchSourceError struct {
	Sources []models.SearchRunSource
	outages map[int]int
}

func (e *NoSearchSourceError) add(source *searchSource) {
	e.Sources = append(e.Sources, source.status)
	if unavailable, lost := source.lostInstance(); lost {
		if e.outages == nil {
			e.outages = map[int]int{}
		}
		e.outages[source.instanceID] = unavailable
	}
}

func (e *NoSearchSourceError) Error() string {
	reasons := make([]string, 0, len(e.Sources))
	for i := range e.Sources {
		reasons = append(reasons, cmp.Or(sourceOutage(&e.Sources[i]), e.Sources[i].InstanceName+" is turned off in qui"))
	}
	return "no selected instance can be searched: " + strings.Join(reasons, "; ")
}

func (e *NoSearchSourceError) Unwrap() error { return ErrInvalidRequest }

func (e *NoSearchSourceError) blockedReason() string {
	if slices.ContainsFunc(e.Sources, func(source models.SearchRunSource) bool { return source.State != models.SearchSourceDisabled }) {
		return scheduleBlockedInstancesUnavailable
	}
	return scheduleBlockedInstancesDisabled
}

func (s *Service) refuseDisabledSource(instance *models.Instance) error {
	if instance.IsActive || !s.MultiInstanceLibraryScan() {
		return nil
	}
	return &NoSearchSourceError{Sources: []models.SearchRunSource{{InstanceID: instance.ID, InstanceName: instance.Name, State: models.SearchSourceDisabled}}}
}

func (s *Service) readSingleSource(ctx context.Context, instanceID int) error {
	var source *models.Instance
	if s.MultiInstanceLibraryScan() {
		instance, err := s.instanceStore.Get(ctx, instanceID)
		if err != nil {
			return fmt.Errorf("load instance %d: %w", instanceID, err)
		}
		if err := s.refuseDisabledSource(instance); err != nil {
			return err
		}
		source = instance
	}
	read := s.syncManager.GetTorrentRefs
	if fresh, ok := s.syncManager.(freshTorrentReader); ok {
		read = fresh.GetTorrentRefsFresh
	}
	_, err := read(ctx, instanceID, qbittorrent.TorrentRefFilter{})
	if err == nil {
		return nil
	}
	if source == nil || !isOutage(ctx, err) {
		return fmt.Errorf("read the torrents of instance %d: %w", instanceID, err)
	}
	return noSingleSource(source, source, err)
}

func (s *Service) singleSourceRouteOutage(ctx context.Context, opts *SearchRunOptions, err error) error {
	outage, refused := errors.AsType[*crossseedroute.RuleError](err)
	if !refused || opts.combined() || !s.MultiInstanceLibraryScan() || !errors.Is(err, crossseedroute.ErrUnavailable) || !isOutage(ctx, err) {
		return err
	}
	needs, needsErr := s.placement.needsOf(ctx, opts.InstanceID)
	if needsErr != nil || needs.crossSeed == nil {
		return err
	}
	return noSingleSource(needs.source, needs.crossSeed, outage.Err)
}

func isOutage(ctx context.Context, err error) bool {
	return ctx.Err() == nil && !errors.Is(err, qbittorrent.ErrLoadInstance)
}

func noSingleSource(source, unavailable *models.Instance, err error) error {
	log.Warn().Err(err).Int("instanceID", source.ID).Int("unavailableInstanceID", unavailable.ID).
		Msg("[CROSSSEED-SCHEDULE] The selected instance cannot be searched")
	blocker := blockedBy(unavailable, err)
	lost := &searchSource{
		instanceID: source.ID, blocked: true, turnedOff: blocker.turnedOff,
		status: models.SearchRunSource{InstanceID: source.ID, InstanceName: source.Name, State: models.SearchSourceUnavailable},
	}
	lost.setOutage(blocker)
	refused := &NoSearchSourceError{}
	refused.add(lost)
	return refused
}

type sourceNeeds struct {
	source    *models.Instance
	crossSeed *models.Instance
	route     *models.CrossSeedRoute
	clients   []neededClient
	err       error
}

func (needs *sourceNeeds) routeRules() neededClient {
	return neededClient{instance: needs.crossSeed, route: needs.route}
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
	turnedOff    bool
	backoff      bool
	pending      bool
	cause        string
	client       clientKey
}

func blockedBy(instance *models.Instance, err error) *sourceBlocker {
	cause := strings.TrimPrefix(err.Error(), crossseedroute.ErrUnavailable.Error()+": ")
	cause = strings.TrimPrefix(cause, instance.Name+": ")
	if qbittorrent.IsDeadlineExpired(err) {
		cause = "qBittorrent did not answer in time"
	}
	return &sourceBlocker{
		instanceID: instance.ID, instanceName: instance.Name, cause: cause, turnedOff: errors.Is(err, qbittorrent.ErrInstanceDisabled),
		backoff: errors.Is(err, qbittorrent.ErrInstanceInBackoff), pending: errors.Is(err, errNoAnswerYet),
	}
}

func (s *Service) askNeeds(ctx, patience context.Context, clients *clientChecks, fresh, alone bool, sources ...*searchSource) []sourceNeeds {
	needs := make([]sourceNeeds, len(sources))
	for i, source := range sources {
		needs[i], needs[i].err = s.placement.needsOf(ctx, source.instanceID)
	}
	clients.ask(ctx, patience, needs, fresh, alone)
	return needs
}

func (s *Service) blockerOf(clients *clientChecks, source *searchSource, needs *sourceNeeds) *sourceBlocker {
	if needs.err != nil {
		return blockedBy(&models.Instance{ID: source.instanceID, Name: source.status.InstanceName}, needs.err)
	}
	s.searchMu.Lock()
	source.status.CrossSeedInstanceID, source.status.CrossSeedInstanceName = 0, ""
	if needs.crossSeed != nil {
		source.status.CrossSeedInstanceID, source.status.CrossSeedInstanceName = needs.crossSeed.ID, needs.crossSeed.Name
	}
	s.searchMu.Unlock()
	if !needs.source.IsActive {
		return &sourceBlocker{instanceID: needs.source.ID, instanceName: needs.source.Name, disabled: true, turnedOff: true}
	}
	client, err := clients.outageOf(needs.clients)
	if err == nil {
		return nil
	}
	instance := client.instance
	switch {
	case client.route != nil && errors.Is(err, crossseedroute.ErrUnavailable):
		err = errors.Unwrap(err)
	case client.route != nil && !qbittorrent.IsDeadlineExpired(err):
		instance = needs.source
	}
	blocker := blockedBy(instance, err)
	blocker.client = client.key()
	return blocker
}

func (opts *SearchRunOptions) newSources() []*searchSource {
	ids := opts.instances()
	sources := make([]*searchSource, 0, len(ids))
	for _, id := range ids {
		sources = append(sources, &searchSource{
			instanceID: id,
			status:     models.SearchRunSource{InstanceID: id, InstanceName: opts.instanceNames[id], State: models.SearchSourcePending},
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
	needs := s.askNeeds(ctx, ctx, clients, true, false, sources...)
	refused := &NoSearchSourceError{}
	for i, source := range sources {
		s.noteBlocker(source, s.blockerOf(clients, source, &needs[i]))
		if source.blocked {
			refused.add(source)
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
	s.completeSources(state, nil)
	fresh := state.clients.reread || slices.ContainsFunc(state.sources, func(source *searchSource) bool { return source.suspect })
	if !state.clients.passDue() && !fresh && !state.canRejoin() {
		return nil
	}
	state.clients.reread = false
	open := make([]*searchSource, 0, len(state.sources))
	for _, source := range state.sources {
		if !source.loaded || source.suspect || source.hasWork() || state.clients.recovered(source.blockedOn) {
			open = append(open, source)
			if !state.clients.atLimit {
				state.clients.forget(source.failedOn)
			}
		}
	}
	err := s.checkEach(ctx, state, fresh, false, open...)
	s.saveSettled(ctx, state, nil)
	return err
}

func (s *Service) rejoinAnswered(ctx context.Context, state *searchRunState) {
	state.clients.takeAnswers()
	for _, source := range state.sources {
		if !source.loaded || !state.clients.recovered(source.blockedOn) {
			continue
		}
		needs, err := s.placement.needsOf(ctx, source.instanceID)
		if ctx.Err() != nil {
			return
		}
		needs.err = err
		if needs.route != nil {
			needs.clients = append(needs.clients, needs.routeRules())
		}
		s.noteBlocker(source, s.blockerOf(state.clients, source, &needs))
	}
}

func (state *searchRunState) canRejoin() bool {
	return slices.ContainsFunc(state.sources, func(source *searchSource) bool { return state.clients.recovered(source.blockedOn) })
}

func (s *Service) completeSources(state *searchRunState, searching *searchSource) {
	s.searchMu.Lock()
	defer s.searchMu.Unlock()
	for _, source := range state.sources {
		if source != searching && source.loaded && !source.suspect && source.status.State == models.SearchSourceSearching && !source.hasWork() {
			source.status.State = models.SearchSourceCompleted
		}
	}
}

func (s *Service) saveSettled(ctx context.Context, state *searchRunState, searching *searchSource) {
	if !state.opts.combined() {
		return
	}
	s.completeSources(state, searching)
	s.searchMu.RLock()
	saved := !state.uncommitted && slices.EqualFunc(state.run.Sources, state.sources, func(stored models.SearchRunSource, source *searchSource) bool {
		return stored.State == source.status.State || stored.State.Open() && source.status.State.Open()
	})
	s.searchMu.RUnlock()
	if !saved {
		s.persistSearchRun(ctx, state)
	}
}

func (s *Service) settleSource(ctx context.Context, state *searchRunState, source *searchSource) error {
	if !state.opts.combined() {
		return nil
	}
	var err error
	if source.suspect {
		err = s.checkEach(ctx, state, true, true, source)
	}
	s.saveSettled(ctx, state, nil)
	return err
}

func (s *Service) checkEach(ctx context.Context, state *searchRunState, fresh, alone bool, sources ...*searchSource) error {
	patience, cancel := context.WithTimeout(ctx, clientCheckWait)
	defer cancel()
	needs := s.askNeeds(ctx, patience, state.clients, fresh, alone, sources...)
	for i, source := range sources {
		if i > 0 {
			s.saveSettled(ctx, state, nil)
		}
		if err := s.checkSource(ctx, state, source, &needs[i]); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) checkSource(ctx context.Context, state *searchRunState, source *searchSource, needs *sourceNeeds) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	blocker := s.blockerOf(state.clients, source, needs)
	recovered := blocker == nil && source.blocked
	if blocker == nil && !source.loaded {
		err := s.loadSource(ctx, state, source)
		switch {
		case ctx.Err() != nil:
			return ctx.Err()
		case errors.Is(err, errListTorrents):
			client := neededClient{instance: &models.Instance{ID: source.instanceID, Name: source.status.InstanceName}}
			state.clients.record(client.key(), clientAnswer{err: err})
			blocker = blockedBy(client.instance, err)
		case err != nil:
			return err
		}
	}
	s.noteBlocker(source, blocker)
	if recovered && !source.blocked && source.hasWork() && state.queue == models.LibraryScanRepeats {
		state.openQueue(models.LibraryScanFirstSearches)
	}
	return nil
}

func (s *Service) noteBlocker(source *searchSource, blocker *sourceBlocker) {
	wasBlocked := source.blocked
	keepsCause := blocker != nil && blocker.pending && source.status.UnavailableInstanceID == blocker.instanceID && (wasBlocked || source.failedOn == blocker.instanceID)
	source.blocked, source.suspect, source.failedOn, source.blockedOn = blocker != nil, false, 0, clientKey{}
	source.turnedOff = blocker != nil && blocker.turnedOff
	if blocker != nil {
		source.blockedOn = blocker.client
	}
	s.searchMu.Lock()
	status := &source.status
	switch {
	case blocker == nil && source.loaded:
		status.State = source.workState()
	case blocker == nil:
		status.State = models.SearchSourcePending
	case blocker.disabled:
		status.State = models.SearchSourceDisabled
	case source.searched:
		status.State = models.SearchSourceInterrupted
	default:
		status.State = models.SearchSourceUnavailable
	}
	if blocker != nil && !blocker.disabled && !keepsCause {
		source.setOutage(blocker)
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

func (s *Service) noteApply(source *searchSource, reads *linkedReads, failed bool) {
	source.suspect = failed
	if reads == nil || reads.outage == nil {
		return
	}
	source.failedOn = reads.outage.instanceID
	s.searchMu.Lock()
	source.setOutage(reads.outage)
	s.searchMu.Unlock()
}

func (source *searchSource) hasWork() bool {
	return len(source.movedToRepeats) > 0 || slices.ContainsFunc(source.queue[source.index:], func(torrent *qbt.Torrent) bool {
		return !source.skipCache[torrent.Hash]
	})
}

func (source *searchSource) workState() models.SearchSourceState {
	switch {
	case source.status.TotalTorrents > 0 && source.hasWork():
		return models.SearchSourceSearching
	case source.status.TotalTorrents > 0:
		return models.SearchSourceCompleted
	case source.matched:
		return models.SearchSourceNothingDue
	default:
		return models.SearchSourceNoMatches
	}
}

func (s *Service) deferCandidate(ctx context.Context, state *searchRunState, candidate searchCandidate, suspect bool) bool {
	if !state.opts.combined() {
		return false
	}
	source := candidate.source
	source.index--
	if err := s.checkEach(ctx, state, suspect, true, source); err != nil || !source.blocked {
		source.index++
		return false
	}
	state.clients.reread = true
	s.searchMu.Lock()
	state.run.Processed--
	source.status.Processed--
	s.searchMu.Unlock()
	s.saveSettled(ctx, state, nil)
	return true
}

func (state *searchRunState) closeSources(canceled bool) {
	if !state.opts.combined() {
		return
	}
	finished, idle, lost := false, false, state.lastError != nil
	for _, source := range state.sources {
		status := &source.status
		if !source.blocked && !status.State.Finished() {
			status.State = models.SearchSourceCompleted
			if (canceled || state.lastError != nil) && (state.unfinished == source || source.suspect || !source.loaded || source.hasWork()) {
				status.State = models.SearchSourceStopped
			}
		}
		finished = finished || status.State.Finished()
		idle = idle || status.State.Finished() && status.Processed == 0
		if outage := sourceOutage(status); outage != "" {
			outage += source.outageEffect()
			state.outages = append(state.outages, outage)
			addRunError(state.run, outage)
			lost = true
		}
	}
	switch {
	case state.run.Status == models.CrossSeedSearchRunStatusSuccess && !finished:
		state.run.Status = models.CrossSeedSearchRunStatusFailed
		if state.run.ErrorMessage == nil {
			addRunError(state.run, "every selected instance was turned off in qui")
		}
	case lost && finished && (state.run.Status == models.CrossSeedSearchRunStatusSuccess || state.lastError != nil),
		lost && idle && state.run.Status == models.CrossSeedSearchRunStatusFailed:
		state.run.Status = models.CrossSeedSearchRunStatusPartial
	}
}
