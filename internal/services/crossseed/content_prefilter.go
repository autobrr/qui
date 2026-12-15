// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
	"github.com/rs/zerolog/log"

	internalqb "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/releases"
	"github.com/autobrr/qui/pkg/stringutils"
)

var contentPrefilterPolicy = matchPolicy{SizeTolerancePercent: 0, SkipSizeCheck: true}

type contentPrefilterCandidate struct {
	view internalqb.CrossInstanceTorrentView
	read namedRelease
}

type contentPrefilterMatchedTorrent struct {
	view           internalqb.CrossInstanceTorrentView
	trackerDomains []string
	matchType      string
}

type contentPrefilterRejectedTorrent struct {
	Hash           string
	Name           string
	Reason         string
	trackerDomains []string
}

func (s *Service) findLayoutAwareContentPrefilterMatches(
	ctx context.Context,
	instanceID int,
	sourceHash string,
	sourceTorrent *qbt.Torrent,
	sourceRelease *rls.Release,
	instanceTorrents []internalqb.CrossInstanceTorrentView,
) ([]contentPrefilterMatchedTorrent, []string, map[infohash.Hash]contentPrefilterRejectedTorrent, error) {
	sourceFiles, err := s.getTorrentFilesCached(ctx, s.syncManager, instanceID, sourceHash)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("failed to load source torrent files for content filtering: %w", err)
	}

	sourceRead := namedRelease{release: sourceRelease, rawName: sourceTorrent.Name}
	if nameNeedsFiles(sourceRelease) {
		sourceRead, _ = s.readSearchSource(ctx, sourceTorrent, sourceFiles)
	}

	normalizer := normalizerForService(s)
	sourceLayout := contentPrefilterLayoutSummary(sourceFiles, normalizer)
	prepared := s.prepareContentPrefilterSource(sourceHash, sourceTorrent, sourceRead, sourceFiles)
	scanTorrents := instanceTorrents
	if narrowed, ok := s.heldTitles.prefilterViews(instanceID, instanceTorrents, prepared.titleKeys, prepared.sourceSize, prepared.allowEmptyTitle); ok {
		scanTorrents = narrowed
	}
	reads := s.readLocalTorrents(ctx, instanceID, viewTorrents(scanTorrents))
	candidates := s.collectContentPrefilterCandidatesWithSource(instanceID, prepared, scanTorrents, reads)
	if len(candidates) == 0 {
		return nil, nil, nil, nil
	}

	candidateTorrents := make([]*qbt.Torrent, 0, len(candidates))
	for _, candidate := range candidates {
		candidateTorrents = append(candidateTorrents, candidate.view.Torrent)
	}
	filesByHash := batchLoadCandidateFiles(ctx, s.syncManager, instanceID, candidateTorrents, internalqb.FileListRead{})

	matchedContent := make([]contentPrefilterMatchedTorrent, 0, len(candidates))
	contentMatches := make([]string, 0, len(candidates))
	rejectedContent := make(map[infohash.Hash]contentPrefilterRejectedTorrent)
	var partialContent []string
	for _, candidate := range candidates {
		candidateFiles, ok := filesByHash[candidate.view.Hash]
		if !ok || len(candidateFiles) == 0 {
			log.Debug().
				Str("sourceHash", sourceHash).
				Str("sourceName", sourceTorrent.Name).
				Str("candidateHash", candidate.view.Hash).
				Str("candidateName", candidate.view.Name).
				Str("sourceLayout", sourceLayout).
				Msg("crossseed: rejected existing content prefilter candidate because files were unavailable")
			continue
		}

		matchResult := s.matcher().getMatchTypeWithReason(sourceRead.release, candidate.read.release, sourceFiles, candidateFiles, contentPrefilterPolicy.SizeTolerancePercent)
		candidateLayout := contentPrefilterLayoutSummary(candidateFiles, normalizer)
		if contentPrefilterAcceptsMatchType(matchResult.MatchType) && !holdsEveryUsableFile(candidateFiles, sourceFiles, normalizer) {
			partialContent = append(partialContent, fmt.Sprintf("%s (%s)", candidate.view.Name, strings.Join(s.extractTrackerDomainsFromTorrent(candidate.view.Torrent), ", ")))
			continue
		}
		if !contentPrefilterAcceptsMatchType(matchResult.MatchType) {
			trackerDomains := s.extractTrackerDomainsFromTorrent(candidate.view.Torrent)
			rejection := contentPrefilterRejectedTorrent{
				Hash:           candidate.view.Hash,
				Name:           candidate.view.Name,
				Reason:         matchResult.Reason,
				trackerDomains: trackerDomains,
			}
			for _, key := range contentPrefilterHashKeys(candidate.view) {
				rejectedContent[key] = rejection
			}

			log.Debug().
				Str("sourceHash", sourceHash).
				Str("sourceName", sourceTorrent.Name).
				Str("candidateHash", candidate.view.Hash).
				Str("candidateName", candidate.view.Name).
				Str("sourceLayout", sourceLayout).
				Str("candidateLayout", candidateLayout).
				Str("rejectionReason", matchResult.Reason).
				Msg("crossseed: rejected existing content prefilter candidate after file-level matching")
			continue
		}

		trackerDomains := s.extractTrackerDomainsFromTorrent(candidate.view.Torrent)
		matchedContent = append(matchedContent, contentPrefilterMatchedTorrent{
			view:           candidate.view,
			trackerDomains: trackerDomains,
			matchType:      matchResult.MatchType,
		})
		contentMatches = append(contentMatches, fmt.Sprintf("%s (%s)", candidate.view.Name, candidate.view.InstanceName))

		log.Trace().
			Str("sourceHash", sourceHash).
			Str("sourceName", sourceTorrent.Name).
			Str("candidateHash", candidate.view.Hash).
			Str("candidateName", candidate.view.Name).
			Str("sourceLayout", sourceLayout).
			Str("candidateLayout", candidateLayout).
			Str("matchType", matchResult.MatchType).
			Strs("trackerDomains", trackerDomains).
			Msg("crossseed: accepted existing content prefilter candidate after file-level matching")
	}

	if len(partialContent) > 0 {
		log.Trace().
			Str("sourceHash", sourceHash).
			Str("sourceName", sourceTorrent.Name).
			Str("sourceLayout", sourceLayout).
			Strs("partialTorrents", partialContent).
			Msg("crossseed: existing torrents hold only part of the source, so they do not count toward Seeded trackers")
	}

	if len(rejectedContent) == 0 {
		rejectedContent = nil
	}

	return matchedContent, contentMatches, rejectedContent, nil
}

type contentPrefilterSource struct {
	matcher         matcher
	sourceHashes    []infohash.Hash
	sourceRead      namedRelease
	sourceFile      namedRelease
	hasSourceFile   bool
	sourceSize      int64
	titleKeys       []string
	allowEmptyTitle bool
}

func (s *Service) prepareContentPrefilterSource(
	sourceHash string,
	sourceTorrent *qbt.Torrent,
	sourceRead namedRelease,
	sourceFiles qbt.TorrentFiles,
) contentPrefilterSource {
	m := s.matcher()
	normalizer := m.normalizer()
	readKeys := m.titleKeys(sourceRead)
	prepared := contentPrefilterSource{
		matcher:         m,
		sourceRead:      sourceRead,
		sourceSize:      sourceFilesTotalSize(sourceFiles),
		titleKeys:       readKeys,
		allowEmptyTitle: len(readKeys) == 0,
	}
	if sourceTorrent != nil {
		prepared.sourceHashes = parseHashes(sourceHash, sourceTorrent.Hash, sourceTorrent.InfohashV1, sourceTorrent.InfohashV2)
	} else {
		prepared.sourceHashes = parseHashes(sourceHash)
	}
	if sourceFileName := contentPrefilterLargestUsableFileName(sourceFiles, normalizer); sourceFileName != "" {
		baseName := fileBaseName(sourceFileName)
		prepared.sourceFile = namedRelease{release: m.parseFileRelease(baseName), rawName: baseName}
		prepared.hasSourceFile = true
		fileKeys := m.titleKeys(prepared.sourceFile)
		if len(fileKeys) == 0 {
			prepared.allowEmptyTitle = true
		}
		for _, key := range fileKeys {
			if !slices.Contains(prepared.titleKeys, key) {
				prepared.titleKeys = append(prepared.titleKeys, key)
			}
		}
	}
	return prepared
}

func (s *Service) collectContentPrefilterCandidates(
	instanceID int,
	sourceHash string,
	sourceTorrent *qbt.Torrent,
	sourceRead namedRelease,
	sourceFiles qbt.TorrentFiles,
	instanceTorrents []internalqb.CrossInstanceTorrentView,
	reads localReads,
) []contentPrefilterCandidate {
	prepared := s.prepareContentPrefilterSource(sourceHash, sourceTorrent, sourceRead, sourceFiles)
	return s.collectContentPrefilterCandidatesWithSource(instanceID, prepared, instanceTorrents, reads)
}

func (s *Service) collectContentPrefilterCandidatesWithSource(
	instanceID int,
	prepared contentPrefilterSource,
	instanceTorrents []internalqb.CrossInstanceTorrentView,
	reads localReads,
) []contentPrefilterCandidate {
	candidates := make([]contentPrefilterCandidate, 0)
	for _, crossTorrent := range instanceTorrents {
		if crossTorrent.TorrentView == nil || crossTorrent.Torrent == nil {
			continue
		}
		if crossTorrent.InstanceID == instanceID && contentPrefilterMatchesSourceHash(prepared.sourceHashes, crossTorrent.Torrent) {
			continue
		}

		existing := reads.read(prepared.matcher, crossTorrent.InstanceID, crossTorrent.Torrent)
		if !prepared.matches(existing, searchSourceSize(crossTorrent.Torrent)) {
			continue
		}

		candidates = append(candidates, contentPrefilterCandidate{
			view: crossTorrent,
			read: existing,
		})
	}

	return candidates
}

func (p contentPrefilterSource) matches(candidate namedRelease, candidateSize int64) bool {
	exactSize := p.sourceSize > 0 && candidateSize == p.sourceSize
	if !exactSize && !p.allowEmptyTitle && !p.matcher.releaseMatchesTitleKeys(candidate, p.titleKeys) {
		return false
	}

	evidence := matchEvidence{SourceSize: p.sourceSize, CandidateSize: candidateSize}
	if p.matcher.matchVerdict(p.sourceRead, candidate, evidence, contentPrefilterPolicy).Matched {
		return true
	}
	if !p.hasSourceFile {
		return false
	}
	return p.matcher.matchVerdict(p.sourceFile, candidate, evidence, contentPrefilterPolicy).Matched
}

func (m matcher) releaseMatchesTitleKeys(read namedRelease, targets []string) bool {
	if len(targets) == 0 || read.release == nil {
		return false
	}
	var buf [8]string
	for _, title := range m.appendReleaseTitles(buf[:0], read.release, read.rawName) {
		if title != "" && slices.Contains(targets, stringutils.NormalizeForMatching(title)) {
			return true
		}
	}
	if title := numeralFreeTitle(read.release); title != "" && slices.Contains(targets, stringutils.NormalizeForMatching(title)) {
		return true
	}
	if read.unresolvedSeason() {
		if title := releases.SeasonAsTitle(read.release).Title; title != "" && slices.Contains(targets, stringutils.NormalizeForMatching(title)) {
			return true
		}
	}
	return false
}

func contentPrefilterMatchesSourceHash(sourceHashes []infohash.Hash, candidateTorrent *qbt.Torrent) bool {
	for _, hash := range sourceHashes {
		if hash.Is(candidateTorrent.Hash) || hash.Is(candidateTorrent.InfohashV1) || hash.Is(candidateTorrent.InfohashV2) {
			return true
		}
	}
	return false
}

func (h *heldTitles) prefilterViews(
	instanceID int,
	instanceTorrents []internalqb.CrossInstanceTorrentView,
	sourceKeys []string,
	sourceSize int64,
	allowEmptyTitle bool,
) ([]internalqb.CrossInstanceTorrentView, bool) {
	if h == nil || allowEmptyTitle {
		return nil, false
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	inst := h.instances[instanceID]
	if inst == nil || inst.index == nil || inst.snapshot == nil || inst.building || inst.needsBuild {
		return nil, false
	}
	if !inst.matchesInstanceViews(instanceID, instanceTorrents) {
		return nil, false
	}
	if len(instanceTorrents) == 0 {
		return nil, true
	}

	hashes := inst.index.prefilterHashes(sourceKeys, sourceSize)
	if len(hashes) == 0 {
		return nil, true
	}

	torrents := inst.torrents(hashes)
	if len(torrents) != len(hashes) {
		return nil, false
	}
	slices.SortFunc(torrents, func(a, b *qbt.Torrent) int {
		return cmp.Or(strings.Compare(a.Name, b.Name), strings.Compare(a.Hash, b.Hash))
	})

	instanceName := instanceTorrents[0].InstanceName
	views := make([]internalqb.CrossInstanceTorrentView, len(torrents))
	for i, torrent := range torrents {
		views[i] = internalqb.CrossInstanceTorrentView{
			TorrentView:  &internalqb.TorrentView{Torrent: torrent},
			InstanceID:   instanceID,
			InstanceName: instanceName,
		}
	}
	return views, true
}

func (inst *heldInstance) matchesInstanceViews(instanceID int, views []internalqb.CrossInstanceTorrentView) bool {
	if len(inst.index.torrents) != len(views) {
		return false
	}
	if len(views) == 0 {
		return true
	}
	for _, idx := range [2]int{0, len(views) - 1} {
		view := views[idx]
		if view.TorrentView == nil || view.Torrent == nil || view.InstanceID != instanceID {
			return false
		}
		held, ok := inst.index.torrents[view.Hash]
		if !ok || !held.sameAs(view.Torrent) {
			return false
		}
	}
	return true
}

func (x *heldIndex) prefilterHashes(sourceKeys []string, sourceSize int64) []string {
	var seen map[string]struct{}
	var hashes []string
	add := func(hash string) {
		if seen == nil {
			seen = make(map[string]struct{})
		}
		if _, ok := seen[hash]; ok {
			return
		}
		seen[hash] = struct{}{}
		hashes = append(hashes, hash)
	}
	for _, key := range sourceKeys {
		for _, hash := range x.byKey[key] {
			add(hash)
		}
	}
	if sourceSize > 0 {
		for _, hash := range x.bySize[sourceSize] {
			add(hash)
		}
	}
	for hash := range x.waiting {
		add(hash)
	}
	return hashes
}

func contentPrefilterHashKeys(view internalqb.CrossInstanceTorrentView) []infohash.Hash {
	if view.TorrentView == nil || view.Torrent == nil {
		return nil
	}
	return parseHashes(view.Hash, view.InfohashV1, view.InfohashV2)
}

func contentPrefilterAcceptsMatchType(matchType string) bool {
	return matchTypePriority(matchType) > 0
}

func holdsEveryUsableFile(holder, files qbt.TorrentFiles, normalizer *stringutils.Normalizer[string, string]) bool {
	heldSizes := make(map[int64]int, len(holder))
	for _, file := range holder {
		if !shouldIgnoreFile(file.Name, normalizer) {
			heldSizes[file.Size]++
		}
	}
	for _, file := range files {
		if shouldIgnoreFile(file.Name, normalizer) {
			continue
		}
		if heldSizes[file.Size] == 0 {
			return false
		}
		heldSizes[file.Size]--
	}
	return true
}

func contentPrefilterLargestUsableFileName(files qbt.TorrentFiles, normalizer *stringutils.Normalizer[string, string]) string {
	var (
		largestName string
		largestSize int64
	)
	for _, file := range files {
		if shouldIgnoreFile(file.Name, normalizer) {
			continue
		}
		if file.Size > largestSize {
			largestName = file.Name
			largestSize = file.Size
		}
	}
	return largestName
}

func contentPrefilterLayoutSummary(files qbt.TorrentFiles, normalizer *stringutils.Normalizer[string, string]) string {
	layout := classifyTorrentLayout(files, normalizer)

	var (
		usableFiles int
		usableBytes int64
		largestName string
		largestSize int64
	)
	for _, file := range files {
		if shouldIgnoreFile(file.Name, normalizer) {
			continue
		}
		usableFiles++
		usableBytes += file.Size
		if file.Size > largestSize {
			largestSize = file.Size
			largestName = file.Name
		}
	}

	return fmt.Sprintf(
		"%s; files=%d usable=%d usableBytes=%d largest=%q",
		layoutDescription(layout),
		len(files),
		usableFiles,
		usableBytes,
		largestName,
	)
}
