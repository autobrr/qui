// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"slices"
	"sync"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/experimental"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type SearchSourceStatus struct {
	InstanceID             int            `json:"instanceId"`
	InstanceName           string         `json:"instanceName"`
	TotalTorrents          int            `json:"totalTorrents"`
	Processed              int            `json:"processed"`
	TorrentsWithCrossSeeds int            `json:"torrentsWithCrossSeeds"`
	CrossSeedsAdded        int            `json:"crossSeedsAdded"`
	TorrentsFailed         int            `json:"torrentsFailed"`
	TorrentsSkipped        int            `json:"torrentsSkipped"`
	WaitingTorrents        int            `json:"waitingTorrents"`
	ReasonCounts           map[string]int `json:"reasonCounts"`

	State                   SearchSourceState `json:"state"`
	CrossSeedInstanceID     int               `json:"crossSeedInstanceId,omitzero"`
	CrossSeedInstanceName   string            `json:"crossSeedInstanceName,omitempty"`
	UnavailableInstanceID   int               `json:"unavailableInstanceId,omitzero"`
	UnavailableInstanceName string            `json:"unavailableInstanceName,omitempty"`
	UnavailableCause        string            `json:"unavailableCause,omitempty"`
}

func (opts *SearchRunOptions) instances() []int {
	if len(opts.InstanceIDs) == 0 {
		return []int{opts.InstanceID}
	}
	return opts.InstanceIDs
}

func (opts *SearchRunOptions) combined() bool {
	return len(opts.InstanceIDs) > 1
}

func (s *Service) selectSearchInstances(opts *SearchRunOptions) error {
	opts.InstanceIDs = slices.Compact(slices.Sorted(slices.Values(opts.instances())))
	opts.InstanceID = opts.InstanceIDs[0]
	if opts.InstanceID <= 0 {
		return fmt.Errorf("%w: instance id must be positive", ErrInvalidRequest)
	}
	if opts.combined() && !s.experimental.Enabled(experimental.MultiInstanceLibraryScan) {
		return fmt.Errorf("%w: a Library Scan run takes one instance", ErrInvalidRequest)
	}
	return nil
}

func (source *searchSource) queueEnd(queue models.LibraryScanQueue) int {
	if queue == models.LibraryScanFirstSearches {
		return source.firstSearches
	}
	return len(source.queue)
}

func (state *searchRunState) savesTurns() bool {
	return state.opts.combined() && state.opts.Kind == models.CrossSeedSearchRunKindScheduled
}

func (s *Service) openTurns(ctx context.Context, state *searchRunState) error {
	if state.savesTurns() {
		turns, err := s.automationStore.LibraryScanTurns(context.WithoutCancel(ctx))
		if err != nil {
			return err
		}
		state.turns = turns
	}
	if state.opts.Kind == models.CrossSeedSearchRunKindScheduled {
		state.openQueue(models.LibraryScanFirstSearches)
		return nil
	}
	state.source = state.sources[0]
	return nil
}

func (state *searchRunState) openQueue(queue models.LibraryScanQueue) {
	last := state.turns[queue]
	next := slices.IndexFunc(state.sources, func(source *searchSource) bool { return source.instanceID > last })
	state.queue = queue
	state.source = state.sources[max(next, 0)]
}

func (state *searchRunState) passTurn() {
	at := slices.Index(state.sources, state.source)
	state.source = state.sources[(at+1)%len(state.sources)]
}

func (s *Service) nextTurnCandidate(ctx context.Context, state *searchRunState) (searchCandidate, bool, error) {
	ahead := context.WithValue(ctx, libraryRowsKey{}, &keptLibraryRows{byInstance: map[int]libraryRead{}})
	for {
		if err := s.checkSources(ctx, state); err != nil {
			return searchCandidate{}, false, err
		}
		candidate, found, err := s.nextAvailableCandidate(ctx, ahead, state)
		if err != nil || found || !state.canRejoin() && !state.clients.awaitRecovery(ctx) {
			return candidate, found, err
		}
	}
}

func (s *Service) nextAvailableCandidate(ctx, ahead context.Context, state *searchRunState) (searchCandidate, bool, error) {
	for {
		for range state.sources {
			if state.source.blocked {
				state.passTurn()
				continue
			}
			candidate, found, err := s.nextSearchCandidate(ctx, state, state.source)
			for err == nil && found && s.asksOnlySearchedSites(ahead, state, candidate) {
				state.source.movedToRepeats = append(state.source.movedToRepeats, candidate.torrent)
				candidate, found, err = s.nextSearchCandidate(ctx, state, state.source)
			}
			if err != nil || found {
				return candidate, found, err
			}
			state.passTurn()
		}
		if state.queue != models.LibraryScanFirstSearches {
			return searchCandidate{}, false, nil
		}
		for _, source := range state.sources {
			if source.index >= source.firstSearches {
				source.openRepeats()
			}
		}
		state.openQueue(models.LibraryScanRepeats)
	}
}

func (s *Service) endTurn(ctx context.Context, state *searchRunState) {
	if state.savesTurns() {
		if state.unsaved == nil {
			state.unsaved = map[models.LibraryScanQueue]int{}
		}
		if state.turns == nil {
			state.turns = map[models.LibraryScanQueue]int{}
		}
		state.unsaved[state.queue], state.turns[state.queue] = state.source.instanceID, state.source.instanceID
		if err := s.saveTurns(ctx, state); err != nil {
			log.Warn().Err(err).Msg("Failed to save the turn of a Library Scan, trying again after the next search")
		}
	}
	state.passTurn()
}

func (s *Service) saveTurns(ctx context.Context, state *searchRunState) error {
	if s.automationStore == nil {
		return nil
	}
	var failed error
	for queue, instanceID := range state.unsaved {
		if err := s.automationStore.SaveLibraryScanTurn(context.WithoutCancel(ctx), queue, instanceID); err != nil {
			failed = err
			continue
		}
		delete(state.unsaved, queue)
	}
	return failed
}

func (work candidateStaleWork) unsearched() bool {
	return work.newToRedOps || work.newToIndexer
}

type firstSearchCheck struct {
	contentFilter *contentFilterFacts
	gazelle       bool
	err           error
}

func (s *Service) asksOnlySearchedSites(ctx context.Context, state *searchRunState, candidate searchCandidate) bool {
	source, torrent := candidate.source, candidate.torrent
	source.firstSearch = firstSearchCheck{}
	work := source.staleWork[torrent.Hash]
	if state.queue != models.LibraryScanFirstSearches || !state.opts.combined() || !work.searched || !work.unsearched() {
		return false
	}
	return (!work.newToIndexer || !s.asksNewIndexer(ctx, state, candidate)) && (!work.newToRedOps || !s.asksRedOps(ctx, state, candidate))
}

func (s *Service) asksNewIndexer(ctx context.Context, state *searchRunState, candidate searchCandidate) bool {
	source, hash := candidate.source, candidate.torrent.Hash
	history, err := s.newestIndexerSearchHistory(ctx, source, hash, source.duplicateHashes[hash])
	if err != nil {
		source.firstSearch.err = err
		return true
	}
	unsearched := slices.DeleteFunc(slices.Clone(state.resolvedTorznabIndexerIDs), func(id int) bool {
		_, found := history[id]
		return found
	})
	asks, facts := s.searchAsksOneOf(ctx, source.instanceID, candidate.torrent, unsearched)
	source.firstSearch.contentFilter = &facts
	return asks
}

func (s *Service) asksRedOps(ctx context.Context, state *searchRunState, candidate searchCandidate) bool {
	facts := state.scopeFacts(candidate)
	facts.gazelleOnly, facts.canAskGazelle = true, state.gazelleClients.canAsk
	scope := s.collectSearchScope(ctx, candidate.source.instanceID, candidate.torrent, state.sitePick(), facts)
	candidate.source.firstSearch.gazelle, candidate.source.firstSearch.err = scope.asksGazelle(), scope.err
	return scope.err != nil || slices.ContainsFunc(scope.gazelleHosts(), state.gazelleClients.canAsk)
}

const libraryRowsKeptFor = time.Second

type libraryRowsKey struct{}

type libraryRead struct {
	rows []qbittorrent.CrossInstanceTorrentView
	at   time.Time
}

type keptLibraryRows struct {
	mu         sync.Mutex
	byInstance map[int]libraryRead
}

func (s *Service) libraryRows(ctx context.Context, instanceID int) ([]qbittorrent.CrossInstanceTorrentView, error) {
	kept, ok := ctx.Value(libraryRowsKey{}).(*keptLibraryRows)
	if !ok {
		return s.syncManager.GetCachedInstanceTorrents(ctx, instanceID)
	}
	kept.mu.Lock()
	defer kept.mu.Unlock()
	if last, ok := kept.byInstance[instanceID]; ok && time.Since(last.at) < libraryRowsKeptFor {
		return last.rows, nil
	}
	rows, err := s.syncManager.GetCachedInstanceTorrents(ctx, instanceID)
	if err != nil {
		return nil, err
	}
	kept.byInstance[instanceID] = libraryRead{rows: rows, at: time.Now()}
	return rows, nil
}

func (source *searchSource) openRepeats() {
	if len(source.movedToRepeats) == 0 {
		return
	}
	source.queue = slices.Concat(source.movedToRepeats, source.queue[source.firstSearches:])
	slices.SortFunc(source.queue, func(a, b *qbt.Torrent) int {
		return cmp.Compare(source.newestFirst[a.Hash], source.newestFirst[b.Hash])
	})
	source.index, source.firstSearches, source.movedToRepeats = 0, 0, nil
}

func (s *Service) countSourceReason(source *searchSource, reason string) {
	s.searchMu.Lock()
	defer s.searchMu.Unlock()
	if source.status.ReasonCounts == nil {
		source.status.ReasonCounts = map[string]int{}
	}
	source.status.ReasonCounts[reason]++
}

func (state *searchRunState) sourceStatuses() []SearchSourceStatus {
	if !state.opts.combined() {
		return nil
	}
	statuses := make([]SearchSourceStatus, 0, len(state.sources))
	for _, source := range state.sources {
		status := source.status
		status.ReasonCounts = make(map[string]int, len(source.status.ReasonCounts))
		maps.Copy(status.ReasonCounts, source.status.ReasonCounts)
		statuses = append(statuses, status)
	}
	return statuses
}
