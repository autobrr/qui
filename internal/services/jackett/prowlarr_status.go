// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/prowlarr"
	"github.com/autobrr/qui/pkg/redact"
)

const (
	prowlarrStatusInterval = time.Minute
	prowlarrStatusTimeout  = 10 * time.Second
)

type prowlarrServerKey struct {
	baseURL   string
	apiKey    string
	basicUser string
	basicPass string
}

type prowlarrServer struct {
	key    prowlarrServerKey
	client *prowlarr.Client
}

type unavailableInProwlarr struct {
	server     *prowlarrServer
	prowlarrID int
	name       string
	until      time.Time
}

type availableAgain struct {
	id   int
	name string
}

func (p *prowlarrServer) listed(ctx context.Context) (map[int]time.Time, error) {
	ctx, cancel := context.WithTimeout(ctx, prowlarrStatusTimeout)
	defer cancel()
	statuses, err := p.client.GetIndexerStatus(ctx)
	if err != nil {
		return nil, err
	}
	listed := make(map[int]time.Time, len(statuses))
	for _, status := range statuses {
		listed[status.IndexerID] = status.DisabledTill
	}
	return listed, nil
}

func (r *requestSlots) readStatus(ctx context.Context, server *prowlarrServer) (map[int]time.Time, error) {
	key := server.key
	listed, err, _ := r.statusReads.Do(strings.Join([]string{key.baseURL, key.apiKey, key.basicUser, key.basicPass}, "\x00"), func() (any, error) {
		return server.listed(ctx)
	})
	if err != nil {
		return nil, err
	}
	return listed.(map[int]time.Time), nil
}

func (r *requestSlots) readProwlarrStatus(ctx context.Context, indexer *models.TorznabIndexer) (*prowlarrServer, int, map[int]time.Time, error) {
	if r.store == nil {
		return nil, 0, nil, errors.New("no indexer store to read the Prowlarr API key from")
	}
	prowlarrID, err := strconv.Atoi(strings.TrimSpace(indexer.IndexerID))
	if err != nil {
		return nil, 0, nil, fmt.Errorf("prowlarr indexer id %q: %w", indexer.IndexerID, err)
	}
	apiKey, err := r.store.GetDecryptedAPIKey(indexer)
	if err != nil {
		return nil, 0, nil, fmt.Errorf("decrypt prowlarr api key: %w", err)
	}
	basicUser, basicPass, err := indexerBasicAuth(r.store, indexer)
	if err != nil {
		return nil, 0, nil, fmt.Errorf("decrypt prowlarr basic auth password: %w", err)
	}
	client := NewClient(indexer.BaseURL, apiKey, basicUser, basicPass, indexer.Backend, indexer.TimeoutSeconds)
	server := &prowlarrServer{key: prowlarrServerKey{baseURL: client.baseURL, apiKey: apiKey, basicUser: client.basicUser, basicPass: client.basicPass}, client: client.prowlarr}
	listed, err := r.readStatus(ctx, server)
	if err != nil {
		return nil, 0, nil, err
	}
	return server, prowlarrID, listed, nil
}

func (r *requestSlots) prowlarrWaitKind(ctx context.Context, indexer *models.TorznabIndexer, scope string) (WaitKind, *RateLimitError) {
	server, prowlarrID, listed, err := r.readProwlarrStatus(ctx, indexer)
	if err != nil {
		log.Warn().Err(err).Int("indexer_id", indexer.ID).Str("indexer", indexer.Name).Str("prowlarr", redact.URLString(indexer.BaseURL)).Msg("Could not read Prowlarr's indexer status list")
		return WaitRateLimit, nil
	}
	if until, ok := listed[prowlarrID]; ok {
		return WaitProwlarrUnavailable, r.markUnavailable(ctx, indexer, scope, server, prowlarrID, until)
	}
	if scope == rateLimitScopeQuery {
		return WaitProwlarrQueryLimit, nil
	}
	return WaitRateLimit, nil
}

func (r *requestSlots) markUnavailable(ctx context.Context, indexer *models.TorznabIndexer, scope string, server *prowlarrServer, prowlarrID int, until time.Time) *RateLimitError {
	r.mu.Lock()
	state := r.stateLocked(indexer.ID)
	entered := state.unavailable == nil || !state.unavailable.until.After(time.Now())
	state.unavailable = &unavailableInProwlarr{server: server, prowlarrID: prowlarrID, name: indexer.Name, until: until}
	delete(state.scopeWaits, scope)
	_, watching := r.watching[server.key]
	r.watching[server.key] = struct{}{}
	r.mu.Unlock()

	if !watching {
		go r.watchProwlarr(server)
	}
	if entered {
		r.recordIndexerError(ctx, indexer, UnavailableInProwlarrMessage(until), string(WaitProwlarrUnavailable))
		log.Warn().
			Int("indexer_id", indexer.ID).
			Str("indexer", indexer.Name).
			Time("until", until.In(time.Local)).
			Msg("Indexer is Unavailable in Prowlarr after repeated failures. Fix it in Prowlarr, then press Test there")
	}
	if r.publish != nil {
		r.publish()
	}
	return &RateLimitError{IndexerID: indexer.ID, IndexerName: indexer.Name, Kind: WaitProwlarrUnavailable, Scope: scope, RetryAt: until}
}

func (r *requestSlots) watchProwlarr(server *prowlarrServer) {
	timer := time.NewTimer(prowlarrStatusInterval)
	defer timer.Stop()
	for {
		select {
		case <-r.life.Done():
			return
		case <-timer.C:
		}
		if !r.keepWatching(server.key) {
			return
		}
		listed, err := r.readStatus(r.life, server)
		if err != nil {
			log.Trace().Err(err).Str("prowlarr", redact.URLString(server.key.baseURL)).Msg("Could not read Prowlarr's indexer status list")
		} else {
			log.Trace().Str("prowlarr", redact.URLString(server.key.baseURL)).Int("listed", len(listed)).Msg("Read Prowlarr's indexer status list")
			r.applyProwlarrStatus(server.key, listed)
		}
		timer.Reset(prowlarrStatusInterval)
	}
}

func (r *requestSlots) keepWatching(key prowlarrServerKey) bool {
	now := time.Now()
	var back []availableAgain
	watching := false

	r.mu.Lock()
	for indexerID, state := range r.indexers {
		unavailable := state.unavailable
		if unavailable == nil || unavailable.server.key != key {
			continue
		}
		if unavailable.until.After(now) {
			watching = true
			continue
		}
		state.unavailable = nil
		back = append(back, availableAgain{id: indexerID, name: unavailable.name})
	}
	if !watching {
		delete(r.watching, key)
	}
	r.mu.Unlock()

	r.announce(back, false)
	return watching
}

func (r *requestSlots) applyProwlarrStatus(key prowlarrServerKey, listed map[int]time.Time) {
	var back []availableAgain
	changed := false

	r.mu.Lock()
	for indexerID, state := range r.indexers {
		unavailable := state.unavailable
		if unavailable == nil || unavailable.server.key != key {
			continue
		}
		if until, ok := listed[unavailable.prowlarrID]; ok {
			changed = changed || !until.Equal(unavailable.until)
			unavailable.until = until
			continue
		}
		state.unavailable = nil
		back = append(back, availableAgain{id: indexerID, name: unavailable.name})
	}
	r.mu.Unlock()

	r.announce(back, changed)
}

func (r *requestSlots) announce(back []availableAgain, changed bool) {
	for _, indexer := range back {
		log.Info().Int("indexer_id", indexer.id).Str("indexer", indexer.name).Msg("Indexer is available in Prowlarr again")
	}
	if (changed || len(back) > 0) && r.publish != nil {
		r.publish()
	}
}

func (r *requestSlots) recheckUnavailable(ctx context.Context, indexerID int) {
	r.mu.Lock()
	unavailable := r.stateLocked(indexerID).unavailable
	r.mu.Unlock()
	if unavailable == nil {
		return
	}
	listed, err := r.readStatus(ctx, unavailable.server)
	if err != nil {
		log.Debug().Err(err).Int("indexer_id", indexerID).Str("prowlarr", redact.URLString(unavailable.server.key.baseURL)).Msg("Could not read Prowlarr's indexer status list")
		return
	}
	r.applyProwlarrStatus(unavailable.server.key, listed)
}

func (r *requestSlots) forgetUnavailable(indexerID int) {
	r.mu.Lock()
	state, ok := r.indexers[indexerID]
	forgot := ok && state.unavailable != nil
	if forgot {
		state.unavailable = nil
	}
	r.mu.Unlock()

	if forgot && r.publish != nil {
		r.publish()
	}
}
