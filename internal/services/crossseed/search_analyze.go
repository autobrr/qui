// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/arr"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/stringutils"
)

var findGazelleMatch = gazellemusic.FindMatch

func (s *sourceReader) selectContentDetectionRelease(torrentName string, sourceRelease *rls.Release, files qbt.TorrentFiles) (*rls.Release, bool) {
	if sourceRelease == nil {
		return &rls.Release{}, false
	}
	if len(files) == 0 || s == nil {
		return sourceRelease, false
	}
	if isDisc, _ := isDiscLayoutTorrent(files); isDisc {
		discRelease := *sourceRelease
		if isTVRelease(sourceRelease) {
			if discRelease.Type != rls.Series && discRelease.Type != rls.Episode {
				discRelease.Type = rls.Series
			}
		} else {
			discRelease.Type = rls.Movie
		}
		return &discRelease, false
	}

	largestFile := FindLargestFile(files)
	if largestFile == nil {
		return sourceRelease, false
	}

	largestRelease := s.matcher().parseFileRelease(path.Base(largestFile.Name))
	largestRelease = enrichReleaseFromTorrent(largestRelease, sourceRelease)
	if largestRelease.Type == rls.Unknown {
		return sourceRelease, false
	}

	sourceTitle := s.stringNormalizer.Normalize(sourceRelease.Title)
	fileTitle := s.stringNormalizer.Normalize(largestRelease.Title)

	titleMismatch := sourceTitle != "" && fileTitle != "" && sourceTitle != fileTitle &&
		!strings.Contains(sourceTitle, fileTitle) && !strings.Contains(fileTitle, sourceTitle)

	sourceContent := DetermineContentType(sourceRelease)
	fileContent := DetermineContentType(largestRelease)
	contentMismatch := sourceContent.ContentType != "" && sourceContent.ContentType != "unknown" &&
		fileContent.ContentType != "" && fileContent.ContentType != "unknown" &&
		sourceContent.ContentType != fileContent.ContentType

	if contentMismatch && !titleMismatch && fileContent.ContentType == "tv" &&
		(sourceContent.ContentType == "movie" || sourceContent.ContentType == "music") {
		if largestRelease.Episode > 0 || largestRelease.Series > 0 {
			log.Trace().
				Str("torrentName", torrentName).
				Str("largestFile", largestFile.Name).
				Int("episode", largestRelease.Episode).
				Int("series", largestRelease.Series).
				Msg("[CROSSSEED-SEARCH] File has explicit episode markers, using file for TV detection")
			return largestRelease, true
		}
	}

	if titleMismatch || contentMismatch {
		return sourceRelease, false
	}

	log.Trace().
		Str("torrentName", torrentName).
		Str("largestFile", largestFile.Name).
		Str("fileContentType", fileContent.ContentType).
		Str("torrentContentType", sourceContent.ContentType).
		Msg("[CROSSSEED-SEARCH] Using largest file for content type detection")

	return largestRelease, true
}

func (s *Service) AnalyzeTorrentForSearchAsync(ctx context.Context, instanceID int, requested infohash.Hash, enableContentFiltering bool) (*AsyncTorrentAnalysis, error) {
	if instanceID <= 0 {
		return nil, fmt.Errorf("%w: invalid instance id %d", ErrInvalidRequest, instanceID)
	}
	if requested.IsZero() {
		return nil, fmt.Errorf("%w: torrent hash is required", ErrInvalidRequest)
	}

	instance, err := s.instanceStore.Get(ctx, instanceID)
	if err != nil {
		return nil, fmt.Errorf("load instance: %w", err)
	}
	if instance == nil {
		return nil, fmt.Errorf("%w: instance %d not found", ErrInvalidRequest, instanceID)
	}

	torrents, err := s.syncManager.GetTorrentRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{Hashes: []infohash.Hash{requested}})
	if err != nil {
		return nil, fmt.Errorf("load torrents: %w", err)
	}
	if len(torrents) == 0 || s.isHelper(instanceID, torrents[0].Hash) {
		return nil, fmt.Errorf("%w: torrent %s not found in instance %d", ErrTorrentNotFound, requested, instanceID)
	}
	sourceTorrent := torrents[0]
	if err := s.requireSource(instanceID, sourceTorrent); err != nil {
		return nil, err
	}
	hash := sourceTorrent.Hash

	indexerInfo, err := s.jackettService.GetEnabledIndexersInfo(ctx)
	if err != nil {
		log.Warn().Err(err).Msg("Failed to fetch indexer info during analysis, using fallback lookups")
		indexerInfo = make(map[int]jackett.EnabledIndexerInfo)
	}

	sourceFiles, err := s.getTorrentFilesCached(ctx, s.syncManager, instanceID, hash)
	if err != nil {
		return nil, fmt.Errorf("failed to get torrent files: %w", err)
	}

	source := s.readSeason(sourceTorrent.Name, sourceFiles)
	contentDetectionRelease := source.release
	if source.season == nil {
		contentDetectionRelease, _ = s.selectContentDetectionRelease(sourceTorrent.Name, source.release, sourceFiles)
	}
	contentInfo := s.applyCategoryMappingRule(ctx, sourceTorrent, DetermineContentTypeWithFiles(contentDetectionRelease, sourceFiles))

	isDiscLayout, discMarker := isDiscLayoutTorrent(sourceFiles)

	allIndexers, torznabErr := s.configuredIndexerIDs(ctx)

	torrentInfo := &TorrentInfo{
		InstanceID:       instanceID,
		InstanceName:     instance.Name,
		Hash:             sourceTorrent.Hash,
		Name:             sourceTorrent.Name,
		Category:         sourceTorrent.Category,
		Size:             sourceTorrent.Size,
		Progress:         sourceTorrent.Progress,
		ContentType:      contentInfo.ContentType,
		SearchType:       contentInfo.SearchType,
		SearchCategories: contentInfo.Categories,
		RequiredCaps:     contentInfo.RequiredCaps,
		DiscLayout:       isDiscLayout,
		DiscMarker:       discMarker,
	}

	if existing, found := s.asyncFilteringCache.Get(asyncFilteringCacheKey(instanceID, hash)); found {
		if snapshot := existing.Clone(); snapshot != nil && snapshot.contentType == contentInfo.ContentType {
			torrentInfo.AvailableIndexers = snapshot.CapabilityIndexers
			torrentInfo.FilteredIndexers = snapshot.FilteredIndexers
			torrentInfo.ExcludedIndexers = snapshot.ExcludedIndexers
			torrentInfo.ContentMatches = snapshot.ContentMatches

			log.Debug().
				Str("torrentHash", hash).
				Int("instanceID", instanceID).
				Str("contentType", contentInfo.ContentType).
				Int("filteredIndexersCount", len(snapshot.FilteredIndexers)).
				Msg("[CROSSSEED-ASYNC] Reusing filtering state for matching content type")

			return &AsyncTorrentAnalysis{
				TorrentInfo:    torrentInfo,
				FilteringState: existing,
			}, nil
		}
	}

	filteringState := &AsyncIndexerFilteringState{
		CapabilitiesCompleted: false,
		ContentCompleted:      false,
		ExcludedIndexers:      make(map[int]string),
		ContentMatches:        make([]string, 0),
		contentType:           contentInfo.ContentType,
		torznabErr:            torznabErr,
		completed:             make(chan struct{}),
	}

	result := &AsyncTorrentAnalysis{
		TorrentInfo:    torrentInfo,
		FilteringState: filteringState,
	}

	if enableContentFiltering && torznabErr == nil {
		s.asyncFilteringCache.Set(asyncFilteringCacheKey(instanceID, hash), filteringState, ttlcache.DefaultTTL)
	}

	log.Trace().
		Str("torrentHash", hash).
		Int("instanceID", instanceID).
		Ints("allIndexers", allIndexers).
		Bool("enableContentFiltering", enableContentFiltering).
		Msg("[CROSSSEED-ASYNC] Starting async torrent analysis")

	s.filterAnalysisIndexers(ctx, instanceID, hash, allIndexers, contentInfo, indexerInfo, enableContentFiltering, result)

	return result, nil
}

func (s *Service) configuredIndexerIDs(ctx context.Context) ([]int, error) {
	indexersResponse, err := s.jackettService.GetIndexers(ctx)
	if err != nil {
		log.Warn().Err(err).Msg("Failed to get indexers during async analysis")
		return nil, err
	}
	var allIndexers []int
	for _, indexer := range indexersResponse.Indexers {
		if indexer.Configured {
			if id, err := strconv.Atoi(indexer.ID); err == nil {
				allIndexers = append(allIndexers, id)
			}
		}
	}
	return allIndexers, nil
}

func (s *Service) filterAnalysisIndexers(ctx context.Context, instanceID int, hash string, allIndexers []int, contentInfo ContentTypeInfo, indexerInfo map[int]jackett.EnabledIndexerInfo, enableContentFiltering bool, result *AsyncTorrentAnalysis) {
	torrentInfo := result.TorrentInfo
	filteringState := result.FilteringState
	if len(allIndexers) > 0 {
		capabilityIndexers, err := s.jackettService.FilterIndexersForCapabilities(ctx, allIndexers, contentInfo.RequiredCaps, contentInfo.Categories)
		if err != nil {
			log.Warn().Err(err).Msg("Failed to filter indexers by capabilities during async analysis")
			capabilityIndexers = allIndexers
		}

		filteringState.Lock()
		filteringState.CapabilityIndexers = append([]int(nil), capabilityIndexers...)
		filteringState.CapabilitiesCompleted = true
		filteringState.Unlock()
		torrentInfo.AvailableIndexers = capabilityIndexers

		log.Trace().
			Str("torrentHash", hash).
			Int("instanceID", instanceID).
			Int("allIndexersCount", len(allIndexers)).
			Int("capabilityIndexersCount", len(capabilityIndexers)).
			Bool("enableContentFiltering", enableContentFiltering).
			Msg("[CROSSSEED-ASYNC] Capability filtering completed synchronously")

		if enableContentFiltering {
			if len(capabilityIndexers) > 0 {
				go func() {
					defer close(filteringState.completed)
					s.performAsyncContentFiltering(context.WithoutCancel(ctx), instanceID, hash, capabilityIndexers, indexerInfo, filteringState)
				}()
			} else {
				filteringState.Lock()
				filteringState.FilteredIndexers = []int{}
				filteringState.ContentCompleted = true
				filteringState.Unlock()
				log.Debug().
					Str("torrentHash", hash).
					Int("instanceID", instanceID).
					Msg("[CROSSSEED-ASYNC] No indexers remain after capability filtering, skipping content filtering")
			}
		} else {
			filteringState.Lock()
			filteringState.FilteredIndexers = append([]int(nil), capabilityIndexers...)
			filteringState.ContentCompleted = true
			filteringState.Unlock()
			torrentInfo.FilteredIndexers = capabilityIndexers
		}
	} else {
		filteringState.Lock()
		filteringState.CapabilityIndexers = []int{}
		filteringState.FilteredIndexers = []int{}
		filteringState.CapabilitiesCompleted = true
		filteringState.ContentCompleted = true
		filteringState.Unlock()
	}
}

func (s *Service) performAsyncContentFiltering(ctx context.Context, instanceID int, hash string, indexerIDs []int, indexerInfo map[int]jackett.EnabledIndexerInfo, state *AsyncIndexerFilteringState) {
	log.Trace().
		Str("torrentHash", hash).
		Int("instanceID", instanceID).
		Ints("indexerIDs", indexerIDs).
		Msg("[CROSSSEED-ASYNC] Starting background content filtering")

	filteredIndexers, excludedIndexers, contentMatches, rejectedContent, err := s.filterIndexersByExistingContent(ctx, instanceID, hash, indexerIDs, indexerInfo)

	state.Lock()
	var snapshot *AsyncIndexerFilteringState
	if err != nil {
		log.Warn().Err(err).Msg("Failed to filter indexers by existing content during async filtering")
		state.Error = fmt.Sprintf("Content filtering failed: %v", err)
		state.FilteredIndexers = append([]int(nil), indexerIDs...)
		state.ExcludedIndexers = nil
		state.ContentMatches = nil
		state.rejectedContentCandidates = nil
	} else {
		state.Error = ""
		state.FilteredIndexers = append([]int(nil), filteredIndexers...)
		if len(excludedIndexers) > 0 {
			state.ExcludedIndexers = make(map[int]string, len(excludedIndexers))
			maps.Copy(state.ExcludedIndexers, excludedIndexers)
		} else {
			state.ExcludedIndexers = nil
		}
		state.ContentMatches = append([]string(nil), contentMatches...)
		if len(rejectedContent) > 0 {
			state.rejectedContentCandidates = make(map[string]contentPrefilterRejectedTorrent, len(rejectedContent))
			maps.Copy(state.rejectedContentCandidates, rejectedContent)
		} else {
			state.rejectedContentCandidates = nil
		}
	}

	state.ContentCompleted = true
	snapshot = state.cloneLocked()
	state.Unlock()

	log.Trace().
		Str("torrentHash", hash).
		Int("instanceID", instanceID).
		Int("originalIndexerCount", len(indexerIDs)).
		Int("filteredIndexerCount", len(snapshot.FilteredIndexers)).
		Int("excludedIndexerCount", len(snapshot.ExcludedIndexers)).
		Bool("contentCompleted", snapshot.ContentCompleted).
		Msg("[CROSSSEED-ASYNC] Content filtering completed successfully")

	log.Debug().
		Str("torrentHash", hash).
		Int("instanceID", instanceID).
		Int("inputIndexersCount", len(indexerIDs)).
		Int("filteredIndexersCount", len(snapshot.FilteredIndexers)).
		Int("excludedIndexersCount", len(snapshot.ExcludedIndexers)).
		Int("contentMatchesCount", len(snapshot.ContentMatches)).
		Msg("[CROSSSEED-ASYNC] Background content filtering completed")
}

func (s *Service) AnalyzeTorrentForSearch(ctx context.Context, instanceID int, hash infohash.Hash) (*TorrentInfo, error) {
	asyncResult, err := s.AnalyzeTorrentForSearchAsync(ctx, instanceID, hash, true)
	if err != nil {
		return nil, err
	}

	torrentInfo := asyncResult.TorrentInfo

	stateSnapshot := asyncResult.FilteringState.Clone()
	if stateSnapshot != nil && stateSnapshot.CapabilitiesCompleted {
		torrentInfo.AvailableIndexers = stateSnapshot.CapabilityIndexers
		if stateSnapshot.ContentCompleted {
			torrentInfo.FilteredIndexers = stateSnapshot.FilteredIndexers
			torrentInfo.ExcludedIndexers = stateSnapshot.ExcludedIndexers
			torrentInfo.ContentMatches = stateSnapshot.ContentMatches
		} else {
			torrentInfo.FilteredIndexers = stateSnapshot.CapabilityIndexers
		}

		log.Debug().
			Stringer("torrentHash", hash).
			Int("instanceID", instanceID).
			Bool("capabilitiesCompleted", stateSnapshot.CapabilitiesCompleted).
			Bool("contentCompleted", stateSnapshot.ContentCompleted).
			Int("filteredIndexersCount", len(torrentInfo.FilteredIndexers)).
			Msg("[CROSSSEED-ANALYZE] Returning filtering results")
	} else {
		log.Warn().
			Stringer("torrentHash", hash).
			Int("instanceID", instanceID).
			Msg("[CROSSSEED-ANALYZE] Capability filtering not completed, returning empty results")

		torrentInfo.AvailableIndexers = []int{}
		torrentInfo.FilteredIndexers = []int{}
	}

	_, sourceTorrent, err := s.loadSearchSource(ctx, instanceID, hash)
	if err != nil {
		return nil, err
	}
	clients, err := s.buildGazelleClientSet(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("load RED/OPS settings: %w", err)
	}
	if torrentInfo.GazellePlan, err = s.collectGazellePlan(ctx, instanceID, sourceTorrent, clients); err != nil {
		return nil, err
	}

	return torrentInfo, nil
}

func mapContentTypeToARR(contentType string) arr.ContentType {
	switch contentType {
	case "movie":
		return arr.ContentTypeMovie
	case "tv":
		return arr.ContentTypeTV
	case "anime":
		return arr.ContentTypeAnime
	default:
		return ""
	}
}

func (s *Service) lookupARRExternalIDs(ctx context.Context, title, contentType string) (*arr.ExternalIDsResult, string) {
	if s.arrService == nil {
		return nil, ""
	}
	arrContentType := mapContentTypeToARR(contentType)
	if arrContentType == "" {
		return nil, ""
	}

	result, err := s.arrService.LookupExternalIDs(ctx, title, arrContentType)
	if err != nil {
		log.Debug().Err(err).
			Str("torrentName", title).
			Str("contentType", contentType).
			Msg("[CROSSSEED-SEARCH] ARR ID lookup failed, continuing without IDs")
		return nil, QueryDegradedARRLookupFailed
	}
	if result == nil {
		return nil, ""
	}
	if result.IDs == nil || result.IDs.IsEmpty() {
		log.Debug().
			Str("torrentName", title).
			Str("source", result.Source).
			Int("titles", len(result.Titles)).
			Strs("arrTitles", result.Titles).
			Msg("[CROSSSEED-SEARCH] ARR ID lookup returned no IDs")
		return result, QueryDegradedARRNoIDs
	}

	log.Debug().
		Str("torrentName", title).
		Str("imdbId", result.IDs.IMDbID).
		Int("tmdbId", result.IDs.TMDbID).
		Int("tvdbId", result.IDs.TVDbID).
		Int("tvmazeId", result.IDs.TVMazeID).
		Bool("fromCache", result.FromCache).
		Str("source", result.Source).
		Int("titles", len(result.Titles)).
		Strs("arrTitles", result.Titles).
		Interface("episodeMap", result.EpisodeMap).
		Msg("[CROSSSEED-SEARCH] ARR ID lookup succeeded")
	return result, ""
}

var gazelleBookExtensions = map[string]bool{
	".epub": true,
	".mobi": true,
	".azw3": true,
	".pdf":  true,
	".cbr":  true,
	".cbz":  true,
	".djvu": true,
}

func gazellePlausibleContent(files qbt.TorrentFiles) bool {
	var plausibleBytes, otherBytes int64
	for _, file := range files {
		ext := strings.ToLower(path.Ext(file.Name))
		if gazellemusic.IsAudioExtension(ext) || gazelleBookExtensions[ext] {
			plausibleBytes += file.Size
			continue
		}
		otherBytes += file.Size
	}
	return plausibleBytes > 0 && plausibleBytes >= otherBytes
}

func (s *Service) detectGazelleSourceSite(torrent *qbt.Torrent) (string, bool) {
	if torrent == nil {
		return "", false
	}

	seen := make(map[string]struct{}, 2)

	candidates := []string{torrent.Tracker}
	for _, tr := range torrent.Trackers {
		candidates = append(candidates, tr.Url)
	}
	for _, c := range candidates {
		domain := normalizeLowerTrim(s.syncManager.ExtractDomainFromURL(strings.TrimSpace(c)))
		if domain == "" || domain == "unknown" {
			continue
		}
		if site, ok := gazellemusic.SiteByAnnounceDomain(domain); ok {
			seen[site.Host] = struct{}{}
		}
	}

	if len(seen) != 1 {
		return "", false
	}
	for site := range seen {
		return site, true
	}
	return "", false
}

func (s *Service) searchGazelleMatches(
	ctx context.Context,
	sourceTorrent *qbt.Torrent,
	sourceFiles qbt.TorrentFiles,
	scope searchScope,
	clients *gazelleClientSet,
) gazelleSearchOutcome {
	lookups := slices.Clone(scope.gazelle)
	results := make([]*TorrentSearchResult, len(lookups))
	localMap := buildFileSizeMap(sourceFiles)
	findOpts := gazellemusic.FindOptions{MaxAutoResumeBytes: s.ResumeBudgetBytes(ctx)}
	var wg sync.WaitGroup
	for i, lookup := range lookups {
		if lookup.Status != GazelleWillAsk {
			continue
		}
		wg.Go(func() {
			lookups[i], results[i] = s.askGazelleSite(ctx, lookup, sourceTorrent, scope.exportedTorrent, localMap, clients, scope.sourceInstanceID, sourceFiles, findOpts)
		})
	}
	wg.Wait()

	out := gazelleSearchOutcome{results: []TorrentSearchResult{}, lookups: lookups}
	for _, result := range results {
		if result != nil {
			out.results = append(out.results, *result)
		}
	}
	return out
}

func (s *Service) askGazelleSite(
	ctx context.Context,
	lookup GazelleLookup,
	sourceTorrent *qbt.Torrent,
	torrentBytes []byte,
	localMap map[string]int64,
	clients *gazelleClientSet,
	instanceID int,
	sourceFiles qbt.TorrentFiles,
	findOpts gazellemusic.FindOptions,
) (GazelleLookup, *TorrentSearchResult) {
	host := lookup.Site
	if err := clients.keyErrs[host]; err != nil {
		return lookup.failed(GazelleReasonError, "decrypt API key: "+err.Error()), nil
	}
	client := clients.byHost[host]
	if denied := clients.deniedErr(host); denied != nil {
		return lookup.failed(GazelleReasonKeyRejected, denied.Error()), nil
	}
	clients.markQueried(host)
	lookup.sent = true
	findOpts.Trace = &gazellemusic.FindTrace{}
	match, matchErr := findGazelleMatch(ctx, client, torrentBytes, localMap, searchSourceSize(sourceTorrent), findOpts)
	if errors.Is(matchErr, gazellemusic.ErrAccessDenied) {
		log.Warn().
			Err(matchErr).
			Str("targetHost", host).
			Msg("[CROSSSEED-GAZELLE] Tracker rejects every request; skipping it for the rest of the search")
		clients.deny(host, matchErr)
		s.setKeyRejectedNotice(gazelleLookupSite(lookup), clients.keyGens[host], true, matchErr.Error()) //nolint:contextcheck // the notice notification must outlive the search that opened it
		return lookup.failed(GazelleReasonKeyRejected, matchErr.Error()), nil
	}
	if matchErr != nil {
		log.Warn().
			Err(matchErr).
			Str("targetHost", host).
			Str("hash", sourceTorrent.Hash).
			Msg("[CROSSSEED-GAZELLE] Search failed")
		if limited, ok := errors.AsType[*gazellemusic.RateLimitedError](matchErr); ok {
			return lookup.rateLimited(limited), nil
		}
		if serverErr, ok := errors.AsType[*gazellemusic.ServerError](matchErr); ok {
			return lookup.serverError(serverErr), nil
		}
		if errors.Is(matchErr, gazellemusic.ErrNoAnswer) {
			return lookup.failed(GazelleReasonNoAnswer, matchErr.Error()), nil
		}
		if errors.Is(matchErr, context.DeadlineExceeded) {
			return lookup.failed(GazelleReasonTimedOut, matchErr.Error()), nil
		}
		return lookup.failed(GazelleReasonError, matchErr.Error()), nil
	}
	if match == nil {
		log.Debug().
			Str("targetHost", host).
			Str("hash", sourceTorrent.Hash).
			Msg("[CROSSSEED-GAZELLE] No match found")
		lookup.Status, lookup.Detail = GazelleNoMatch, findOpts.Trace.MissReason
		return lookup, nil
	}

	if match.Host != host {
		lookup.Status, lookup.Detail = GazelleNoMatch, "selected target host changed"
		return lookup, nil
	}
	decision, decisionErr := s.gazelleDecision(instanceID, sourceTorrent, sourceFiles, match)
	if decisionErr != nil {
		lookup.Status, lookup.Detail = GazelleNoMatch, decisionErr.Error()
		return lookup, nil
	}
	log.Info().
		Str("targetHost", host).
		Str("hash", sourceTorrent.Hash).
		Int64("torrentID", match.TorrentID).
		Str("reason", string(match.Kind)).
		Msg("[CROSSSEED-GAZELLE] Match found")

	matchReason := "gazelle:" + string(match.Kind)
	if match.Kind == gazellemusic.MatchAudio {
		matchReason = "gazelle:" + string(gazellemusic.MatchSize)
	}
	lookup.Status = GazelleMatch
	return lookup, &TorrentSearchResult{
		Indexer:              lookup.Name,
		IndexerID:            lookup.IndexerID,
		Title:                match.Title,
		InfoHashV1:           match.TargetHash.String(),
		SearchDecision:       decision,
		DownloadURL:          gazellemusic.BuildDownloadURL(host, match.TorrentID),
		Size:                 match.Size,
		Seeders:              0,
		Leechers:             0,
		CategoryID:           jackett.CategoryAudio,
		CategoryName:         "Audio",
		PublishDate:          "",
		DownloadVolumeFactor: 1,
		UploadVolumeFactor:   1,
		GUID:                 "",
		MatchReason:          matchReason,
		MatchScore:           1.0,
	}
}

type gazelleSearchOutcome struct {
	results []TorrentSearchResult
	lookups []GazelleLookup
}

func (s *Service) startGazelleSearch(
	ctx context.Context,
	sourceTorrent *qbt.Torrent,
	sourceFiles qbt.TorrentFiles,
	scope searchScope,
	clients *gazelleClientSet,
) func() gazelleSearchOutcome {
	if !scope.asksGazelle() {
		outcome := gazelleSearchOutcome{results: []TorrentSearchResult{}, lookups: scope.gazelle}
		return func() gazelleSearchOutcome { return outcome }
	}
	done := make(chan gazelleSearchOutcome, 1)
	go func() {
		gazelleCtx, cancel := context.WithTimeout(ctx, gazelleSearchTimeout)
		defer cancel()
		outcome := s.searchGazelleMatches(gazelleCtx, sourceTorrent, sourceFiles, scope, clients)
		for i, l := range outcome.lookups {
			if (l.Reason == GazelleReasonTimedOut || l.Reason == GazelleReasonNoAnswer) && ctx.Err() != nil {
				outcome.lookups[i].Reason = GazelleReasonError
			}
		}
		s.closeKeyRejectedNotices(outcome.lookups, clients) //nolint:contextcheck // it only closes notices; the shared helper can also open one, which outlives the search
		done <- outcome
	}()
	return sync.OnceValue(func() gazelleSearchOutcome { return <-done })
}

func buildFileSizeMap(files qbt.TorrentFiles) map[string]int64 {
	out := make(map[string]int64, len(files))
	for _, f := range files {
		out[f.Name] = f.Size
	}
	return out
}

func alternateConnectorQuery(query string) (string, bool) {
	tokens := strings.Split(query, " ")

	swapped := false
	for i, tok := range tokens {
		if strings.EqualFold(tok, "and") {
			tokens[i] = "&"
			swapped = true
		}
	}
	if swapped {
		return strings.Join(tokens, " "), true
	}

	for i, tok := range tokens {
		if tok == "&" {
			tokens[i] = "and"
			swapped = true
		}
	}
	if swapped {
		return strings.Join(tokens, " "), true
	}

	return "", false
}

func AlternateTitleQuery(primaryQuery string, release *rls.Release, arrTitles []string, releaseName string) (query string, season int, ok bool) {
	side := namedRelease{release: release, rawName: releaseName}
	if isTVRelease(release) {
		side.seasonNumeral = inferredSeasonNumeral(release)
	}
	return matcher{}.alternateTitleQuery(primaryQuery, side, arrTitles)
}

func TitlesMatch(source *rls.Release, sourceName string, candidate *rls.Release, candidateName string) bool {
	var comparison releaseComparison
	matcher{}.compareTitles(&comparison, withTitleNumeralSeason(source, candidate), withTitleNumeralSeason(candidate, source), sourceName, candidateName, nil, nil)
	return comparison.matched()
}

func (m matcher) alternateTitleQuery(primaryQuery string, side namedRelease, arrTitles []string) (query string, season int, ok bool) {
	release := side.release
	primary := stringutils.NormalizeForMatching(primaryQuery)
	candidates := append([]string(nil), arrTitles...)
	candidates = append(candidates, m.appendReleaseTitles(nil, release, side.rawName)[1:]...)
	candidates = append(candidates, subtitleTitleQuery(release))
	withoutNumeral := ""
	if release.Series > 0 || side.seasonNumeral > 0 {
		withoutNumeral = numeralFreeTitle(release)
		candidates = append(candidates, withoutNumeral)
	}
	for _, candidate := range candidates {
		candidate = strings.TrimSpace(candidate)
		if candidate == "" {
			continue
		}
		if normalized := stringutils.NormalizeForMatching(candidate); normalized == "" || normalized == primary {
			continue
		}
		if candidate == withoutNumeral {
			return candidate, side.seasonNumeral, true
		}
		return candidate, 0, true
	}
	return "", 0, false
}

func subtitleTitleQuery(release *rls.Release) string {
	if release == nil || release.Series > 0 || release.Episode > 0 {
		return ""
	}
	subtitle := strings.TrimSpace(release.Subtitle)
	if subtitle == "" {
		return ""
	}
	const akaMarker = "AKA "
	if stringutils.HasPrefixFold(subtitle, akaMarker) {
		return strings.TrimSpace(subtitle[len(akaMarker):])
	}
	return release.Title + " " + subtitle
}

type gazelleClientSet struct {
	off     bool
	keyGens map[string]uint64
	byHost  map[string]*gazellemusic.Client
	keyErrs map[string]error

	mu      sync.Mutex
	denied  map[string]error
	queried map[string]struct{}
}

func (c *gazelleClientSet) disabled() bool {
	return c != nil && c.off
}

func (c *gazelleClientSet) hosts() []string {
	if c == nil {
		return nil
	}
	hosts := slices.Collect(maps.Keys(c.byHost))
	hosts = append(hosts, slices.Collect(maps.Keys(c.keyErrs))...)
	slices.Sort(hosts)
	return hosts
}

func (c *gazelleClientSet) deniedErr(host string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.denied[host]
}

func (c *gazelleClientSet) canAsk(host string) bool {
	return c.keyErrs[host] == nil && c.deniedErr(host) == nil
}

func (c *gazelleClientSet) deny(host string, err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.denied == nil {
		c.denied = make(map[string]error, 1)
	}
	c.denied[host] = err
}

func (c *gazelleClientSet) markQueried(host string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.queried == nil {
		c.queried = make(map[string]struct{}, len(c.byHost))
	}
	c.queried[host] = struct{}{}
}

func (c *gazelleClientSet) deniedMessage() (message string, allDenied bool) {
	if c == nil {
		return "", false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.denied) == 0 {
		return "", false
	}
	lines := make([]string, 0, len(c.denied))
	for host, err := range c.denied {
		lines = append(lines, c.byHost[host].SourceFlag()+" "+err.Error())
	}
	slices.Sort(lines)
	return strings.Join(lines, "; "), len(c.denied) == len(c.queried)
}

func (s *Service) waitForContentFilteringCompletion(ctx context.Context, state *AsyncIndexerFilteringState) (bool, time.Duration, bool) {
	if state == nil {
		return false, 0, false
	}
	state.RLock()
	completed := state.ContentCompleted
	state.RUnlock()
	if completed {
		return true, 0, false
	}

	start := time.Now()
	waitCtx, cancel := context.WithTimeout(ctx, contentFilteringWaitTimeout)
	defer cancel()

	ticker := time.NewTicker(contentFilteringPollInterval)
	defer ticker.Stop()

	for {
		state.RLock()
		completed := state.ContentCompleted
		state.RUnlock()
		if completed {
			return true, time.Since(start), false
		}

		select {
		case <-state.completed:
			return true, time.Since(start), false
		case <-ticker.C:
			state.RLock()
			completed := state.ContentCompleted
			state.RUnlock()
			if completed {
				return true, time.Since(start), false
			}
		case <-waitCtx.Done():
			err := waitCtx.Err()
			state.RLock()
			finalState := state.ContentCompleted
			state.RUnlock()
			return finalState, time.Since(start), errors.Is(err, context.DeadlineExceeded)
		}
	}
}
