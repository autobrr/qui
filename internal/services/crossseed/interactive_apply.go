// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/autobrr/go-cache/ttlcache"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/pkg/infohash"
)

type cachedTorrentSearchResults struct {
	results             []TorrentSearchResult
	titleRescueAttempts *atomic.Int32
}

func (s *Service) ApplyTorrentSearchResults(ctx context.Context, instanceID int, requested infohash.Hash, req *ApplyTorrentSearchRequest) (*ApplyTorrentSearchResponse, error) {
	ctx = withRouteRun(ctx)
	if req == nil || len(req.Selections) == 0 {
		return nil, fmt.Errorf("%w: no selections provided", ErrInvalidRequest)
	}

	torrents, err := s.syncManager.GetTorrentRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{Hashes: []infohash.Hash{requested}})
	if err != nil {
		return nil, err
	}
	if len(torrents) == 0 || s.isHelper(instanceID, torrents[0].Hash) {
		return nil, fmt.Errorf("%w: torrent %s not found in instance %d", ErrTorrentNotFound, requested, instanceID)
	}
	hash := torrents[0].Hash
	sourceID := parseHash(hash)

	cachedSearchResults := s.getCachedSearchResults(instanceID, hash)
	if cachedSearchResults == nil || len(cachedSearchResults.results) == 0 {
		return nil, fmt.Errorf("%w: no cached cross-seed search results found for torrent %s; please run a search before applying selections", ErrInvalidRequest, hash)
	}

	settings, err := s.GetAutomationSettings(ctx)
	if err != nil {
		return nil, err
	}
	defaults := defaultsFor(triggerInteractiveApply, settings)

	useTag := req.UseTag
	tagName := strings.TrimSpace(req.TagName)
	if useTag && tagName == "" {
		tagName = "cross-seed"
	}

	apply := selectionApply{
		instanceID: instanceID,
		hash:       hash,
		sourceID:   sourceID,
		cached:     cachedSearchResults,
		defaults:   defaults,
		req:        req,
		useTag:     useTag,
		tagName:    tagName,
	}

	resultChan := make(chan selectionResult, len(req.Selections))
	var wg sync.WaitGroup

	for i, selection := range req.Selections {
		wg.Add(1)
		go func(idx int, sel TorrentSearchSelection) {
			defer wg.Done()
			result, err := s.applySelection(ctx, apply, sel)
			resultChan <- selectionResult{index: idx, result: result, err: err}
		}(i, selection)
	}

	go func() {
		wg.Wait()
		close(resultChan)
	}()

	results := make([]TorrentSearchAddResult, len(req.Selections))
	var applyErr error
	for res := range resultChan {
		results[res.index] = res.result
		if applyErr == nil && res.err != nil {
			applyErr = res.err
		}
	}
	if applyErr != nil {
		return nil, applyErr
	}

	return &ApplyTorrentSearchResponse{
		Results: results,
	}, nil
}

type selectionResult struct {
	index  int
	result TorrentSearchAddResult
	err    error
}

type selectionApply struct {
	instanceID int
	hash       string
	sourceID   infohash.Hash
	cached     *cachedTorrentSearchResults
	defaults   triggerDefaults
	req        *ApplyTorrentSearchRequest
	useTag     bool
	tagName    string
}

func failedSelection(title, indexer, message string) TorrentSearchAddResult {
	return TorrentSearchAddResult{
		Title:   title,
		Indexer: indexer,
		Success: false,
		Error:   message,
	}
}

func (s *Service) applySelection(ctx context.Context, apply selectionApply, sel TorrentSearchSelection) (TorrentSearchAddResult, error) {
	downloadURL := strings.TrimSpace(sel.DownloadURL)
	guid := strings.TrimSpace(sel.GUID)
	if sel.IndexerID == 0 || (downloadURL == "" && guid == "") {
		return failedSelection(sel.Title, sel.Indexer, "invalid selection"), nil
	}

	cachedResult, err := s.resolveSelectionFromCache(apply.cached.results, sel)
	if err != nil {
		return failedSelection(sel.Title, sel.Indexer, err.Error()), nil
	}

	if !cachedResult.SearchDecision.matchesSource(apply.instanceID, apply.sourceID) {
		return TorrentSearchAddResult{Title: cachedResult.Title, Indexer: cachedResult.Indexer, Error: "file-evidence source binding mismatch"}, nil
	}
	indexerName := sel.Indexer
	if indexerName == "" {
		indexerName = cachedResult.Indexer
	}

	title := sel.Title
	if title == "" {
		title = cachedResult.Title
	}

	duplicateResult, duplicate, err := s.cachedSelectionDuplicateResult(ctx, apply.instanceID, apply.hash, title, indexerName, cachedResult)
	if err != nil {
		return failedSelection(title, indexerName, err.Error()), err
	}
	if duplicate {
		return duplicateResult, nil
	}
	if message, blocked := apply.titleRescueBlock(cachedResult); blocked {
		return failedSelection(title, indexerName, message), nil
	}

	return s.injectSelection(ctx, apply, cachedResult, title, indexerName), nil
}

func (apply selectionApply) titleRescueBlock(cachedResult *TorrentSearchResult) (string, bool) {
	if cachedResult.SearchDecision.Class != searchCandidateClassTitleRescue {
		return "", false
	}
	if apply.defaults.skipRecheck {
		return skippedRecheckMessage, true
	}
	if !apply.cached.reserveTitleRescueAttempt() {
		return "title rescue attempt limit reached for this search", true
	}
	return "", false
}

func (s *Service) injectSelection(ctx context.Context, apply selectionApply, cachedResult *TorrentSearchResult, title, indexerName string) TorrentSearchAddResult {
	torrentBytes, err := s.downloadTorrent(ctx, jackett.TorrentDownloadRequest{
		IndexerID:   cachedResult.IndexerID,
		DownloadURL: cachedResult.DownloadURL,
		GUID:        cachedResult.GUID,
		Title:       cachedResult.Title,
		Size:        cachedResult.Size,
	}, 0)
	if err != nil {
		return failedSelection(title, indexerName, fmt.Sprintf("download torrent: %v", err))
	}

	payload := apply.defaults.request(base64.StdEncoding.EncodeToString(torrentBytes), indexerName)
	payload.TargetInstanceIDs = []int{apply.instanceID}
	if apply.req.StartPaused != nil {
		payload.StartPaused = apply.req.StartPaused
	}
	if apply.useTag {
		payload.Tags = []string{apply.tagName}
	}
	payload.FindIndividualEpisodes = apply.req.FindIndividualEpisodes
	payload.SearchDecision = cachedResult.SearchDecision.bindSource(apply.instanceID, apply.sourceID)

	resp, err := s.injection.CrossSeed(ctx, payload)
	if err != nil {
		return failedSelection(title, indexerName, err.Error())
	}

	torrentName := ""
	infoHash := ""
	if resp.TorrentInfo != nil {
		torrentName = resp.TorrentInfo.Name
		infoHash = resp.TorrentInfo.Hash
	}

	return TorrentSearchAddResult{
		Title:           title,
		Indexer:         indexerName,
		TorrentName:     torrentName,
		InfoHash:        infoHash,
		Success:         resp.Success,
		InstanceResults: resp.Results,
	}
}

func (s *Service) cachedSelectionDuplicateResult(ctx context.Context, instanceID int, sourceHash, title, indexerName string, cachedResult *TorrentSearchResult) (TorrentSearchAddResult, bool, error) {
	if cachedResult == nil {
		return TorrentSearchAddResult{}, false, nil
	}

	hashes := torrentSearchResultInfoHashes(cachedResult.InfoHashV1, cachedResult.InfoHashV2)
	if len(hashes) == 0 {
		return TorrentSearchAddResult{}, false, nil
	}

	existing, exists, err := s.syncManager.HasTorrentByAnyHash(ctx, instanceID, hashes)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return TorrentSearchAddResult{}, false, err
		}
		log.Debug().
			Err(err).
			Int("instanceID", instanceID).
			Int("indexerID", cachedResult.IndexerID).
			Str("indexer", indexerName).
			Str("title", title).
			Strs("infoHashes", hashStrings(hashes)).
			Msg("[CROSSSEED-APPLY] Failed cached-selection duplicate infohash check; continuing with download")
		return TorrentSearchAddResult{}, false, nil
	}
	if !exists {
		return TorrentSearchAddResult{}, false, nil
	}

	const existsMessage = "Torrent already exists in this instance"
	resultHashes := slices.Clone(hashes)
	if existing != nil {
		resultHashes = append(resultHashes, parseHashes(existing.Hash, existing.InfohashV1, existing.InfohashV2)...)
	}
	if rejection, rejected := s.contentPrefilterRejectionForHashes(instanceID, sourceHash, cachedResult.IndexerID, resultHashes); cachedResult.SearchDecision.Class != searchCandidateClassTitleRescue && rejected {
		message := contentPrefilterRejectedExistingMessage(rejection)
		result := TorrentSearchAddResult{
			Title:   title,
			Indexer: indexerName,
			Success: false,
			Error:   message,
		}
		instanceResult := InstanceCrossSeedResult{
			InstanceID:   instanceID,
			InstanceName: s.instanceNameForResult(ctx, instanceID),
			Success:      false,
			Status:       contentPrefilterRejectedExistingStatus(rejection),
			Message:      message,
		}
		if existing != nil {
			result.TorrentName = existing.Name
			result.InfoHash = existing.Hash
			instanceResult.MatchedTorrent = &MatchedTorrent{
				Hash:     existing.Hash,
				Name:     existing.Name,
				Progress: existing.Progress,
				Size:     existing.Size,
			}
		} else if len(hashes) > 0 {
			result.InfoHash = hashes[0].String()
		}
		result.InstanceResults = []InstanceCrossSeedResult{instanceResult}

		event := log.Debug().
			Int("instanceID", instanceID).
			Int("indexerID", cachedResult.IndexerID).
			Str("indexer", indexerName).
			Str("title", title).
			Strs("infoHashes", hashStrings(hashes)).
			Str("sourceHash", sourceHash).
			Str("rejectionReason", rejection.Reason)
		if existing != nil {
			event = event.
				Str("existingHash", existing.Hash).
				Str("existingName", existing.Name)
		}
		event.Msg("[CROSSSEED-APPLY] Failed cached search selection already present after content prefilter rejection")

		return result, true, nil
	}

	result := TorrentSearchAddResult{
		Title:   title,
		Indexer: indexerName,
		Success: false,
		Error:   existsMessage,
	}
	instanceResult := InstanceCrossSeedResult{
		InstanceID:   instanceID,
		InstanceName: s.instanceNameForResult(ctx, instanceID),
		Success:      false,
		Status:       runresult.Exists,
		Message:      existsMessage,
	}
	if existing != nil {
		result.TorrentName = existing.Name
		result.InfoHash = existing.Hash
		instanceResult.MatchedTorrent = &MatchedTorrent{
			Hash:     existing.Hash,
			Name:     existing.Name,
			Progress: existing.Progress,
			Size:     existing.Size,
		}
	} else if len(hashes) > 0 {
		result.InfoHash = hashes[0].String()
	}
	result.InstanceResults = []InstanceCrossSeedResult{instanceResult}

	event := log.Debug().
		Int("instanceID", instanceID).
		Int("indexerID", cachedResult.IndexerID).
		Str("indexer", indexerName).
		Str("title", title).
		Strs("infoHashes", hashStrings(hashes))
	if existing != nil {
		event = event.
			Str("existingHash", existing.Hash).
			Str("existingName", existing.Name)
	}
	event.Msg("[CROSSSEED-APPLY] Skipped cached search selection already present in qBittorrent")

	return result, true, nil
}

func (s *Service) instanceNameForResult(ctx context.Context, instanceID int) string {
	instance, err := s.instanceStore.Get(ctx, instanceID)
	if err != nil || instance == nil {
		return ""
	}
	return instance.Name
}

func (s *Service) cacheSearchResults(instanceID int, hash string, results []TorrentSearchResult) {
	key := searchResultCacheKey(instanceID, hash)

	cloned := cloneTorrentSearchResults(results)

	s.searchResultCache.Set(key, cachedTorrentSearchResults{
		results:             cloned,
		titleRescueAttempts: new(atomic.Int32),
	}, ttlcache.DefaultTTL)
}

func (s *Service) getCachedSearchResults(instanceID int, hash string) *cachedTorrentSearchResults {
	key := searchResultCacheKey(instanceID, hash)
	if cached, found := s.searchResultCache.Get(key); found {
		cloned := cloneTorrentSearchResults(cached.results)
		return &cachedTorrentSearchResults{
			results:             cloned,
			titleRescueAttempts: cached.titleRescueAttempts,
		}
	}

	return nil
}

func (cached *cachedTorrentSearchResults) reserveTitleRescueAttempt() bool {
	if cached == nil || cached.titleRescueAttempts == nil {
		return false
	}
	for {
		used := cached.titleRescueAttempts.Load()
		if used >= maxTitleRescueAttemptsPerSearch {
			return false
		}
		if cached.titleRescueAttempts.CompareAndSwap(used, used+1) {
			return true
		}
	}
}

func cloneTorrentSearchResults(results []TorrentSearchResult) []TorrentSearchResult {
	cloned := make([]TorrentSearchResult, len(results))
	copy(cloned, results)
	for i := range cloned {
		cloned[i].SearchDecision = results[i].SearchDecision.clone()
	}
	return cloned
}

func (s *Service) resolveSelectionFromCache(cached []TorrentSearchResult, selection TorrentSearchSelection) (*TorrentSearchResult, error) {
	if len(cached) == 0 {
		return nil, errors.New("no cached search results available")
	}

	downloadURL := strings.TrimSpace(selection.DownloadURL)
	guid := strings.TrimSpace(selection.GUID)

	if downloadURL == "" && guid == "" {
		return nil, fmt.Errorf("selection %s is missing identifiers", selection.Title)
	}

	for i := range cached {
		result := &cached[i]
		if result.IndexerID != selection.IndexerID {
			continue
		}

		if guid != "" && result.GUID != "" && guid == result.GUID {
			return result, nil
		}

		if downloadURL != "" && downloadURL == result.DownloadURL {
			return result, nil
		}

		if guid != "" && guid == jackett.HiddenGUID(result.IndexerID, result.GUID, result.DownloadURL) {
			return result, nil
		}
	}

	return nil, fmt.Errorf("selection %s does not match cached search results", selection.Title)
}

func searchResultCacheKey(instanceID int, hash string) string {
	if hash == "" {
		return strconv.Itoa(instanceID)
	}
	return fmt.Sprintf("%d:%s", instanceID, hash)
}
