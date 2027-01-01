// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"path"
	"slices"
	"strings"
	"sync"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/releases"
)

type CrossMatchNeeds struct {
	SameExists   bool
	SameSeeding  bool
	SameTags     bool
	SameContent  bool
	OtherExists  bool
	OtherSeeding bool
	OtherShared  bool
}

type CrossMatchResult struct {
	Err                        error
	SameInstanceExists         map[string]struct{}
	SameInstanceSeeding        map[string]struct{}
	OtherInstanceExists        map[string]struct{}
	OtherInstanceSeeding       map[string]struct{}
	SameInstanceTagsByHash     map[string][]string
	SameInstanceContentByHash  map[string][]string
	SameInstanceUnknown        map[string]struct{}
	OtherInstanceUnknown       map[string]struct{}
	OtherInstanceShared        map[string]struct{}
	OtherInstanceSharedUnknown map[string]struct{}
	OfflineLocalInstances      []string
	MemberFiles                map[string]qbt.TorrentFiles
}

type candidateEntry struct {
	hash       string
	tags       string
	seeding    bool
	instanceID int
	savePath   string
	view       *qbittorrent.CrossInstanceTorrentView
}

type candidateKey struct {
	instanceID int
	hash       string
}

func (c candidateEntry) key() candidateKey {
	return candidateKey{instanceID: c.instanceID, hash: c.hash}
}

func newCandidateEntry(view *qbittorrent.CrossInstanceTorrentView, needsSeeding bool) candidateEntry {
	return candidateEntry{
		hash:       view.Hash,
		tags:       view.Tags,
		seeding:    needsSeeding && isTorrentViewSeeding(view),
		instanceID: view.InstanceID,
		savePath:   view.SavePath,
		view:       view,
	}
}

type releaseCandidate struct {
	candidateEntry
	read namedRelease
}

type matchIndex struct {
	byName       map[string][]candidateEntry
	byTitleKey   map[titleEpisodeKey][]*releaseCandidate
	bySize       map[int64][]*releaseCandidate
	episodeFiles map[titleSeasonKey][]*releaseCandidate
}

type titleSeasonKey struct {
	title  string
	season int
}

type titleEpisodeKey struct {
	title   string
	episode int
	date    int
}

const anyDate = -1

const releaseRejectTraceLimit = 10

func releaseDate(r *rls.Release) int {
	if r.Year > 0 && r.Month > 0 && r.Day > 0 {
		return r.Year*10000 + r.Month*100 + r.Day
	}
	return 0
}

func (s *Service) crossMatchSnapshot(ctx context.Context, instanceID int) ([]qbittorrent.CrossInstanceTorrentView, []*models.Instance, error, error) {
	torrents, err := s.syncManager.GetCachedInstanceTorrents(ctx, instanceID)
	if err != nil {
		log.Error().Err(err).Int("instanceID", instanceID).Msg("crossseed: failed to get current instance torrents")
		return nil, nil, nil, err
	}
	instances, listErr := s.instanceStore.List(ctx)
	if listErr != nil {
		log.Error().Err(listErr).Msg("crossseed: failed to list instances for cross-matching")
	}
	return torrents, instances, listErr, nil
}

func newBatchFiles(s *Service, instances []*models.Instance, allPaths bool) *batchFiles {
	return &batchFiles{
		svc:       s,
		instances: instances,
		byKey:     make(map[string]*batchFileData),
		fetched:   make(map[string]qbt.TorrentFiles),
		links:     make(map[string]*localMatchContext),
		linkTiers: make(map[[2]string]localLinkResult),
		folders:   make(map[string]fsops.FileKey),
		allPaths:  allPaths,
	}
}

func addUnknownSets(result *CrossMatchResult, torrents []qbittorrent.CrossInstanceTorrentView, same, other, shared bool) {
	all := func() map[string]struct{} {
		set := make(map[string]struct{}, len(torrents))
		for _, t := range torrents {
			set[t.Hash] = struct{}{}
		}
		return set
	}
	if same {
		result.SameInstanceUnknown = all()
	}
	if other {
		result.OtherInstanceUnknown = all()
	}
	if shared {
		result.OtherInstanceSharedUnknown = all()
	}
}

func indexesOf(n int) []int {
	indexes := make([]int, n)
	for i := range indexes {
		indexes[i] = i
	}
	return indexes
}

func (s *Service) addOtherInstanceFacts(
	ctx context.Context,
	instanceID int,
	torrents []qbittorrent.CrossInstanceTorrentView,
	picks [][]*candidatePick,
	indexes []int,
	needs CrossMatchNeeds,
	files *batchFiles,
	result *CrossMatchResult,
) {
	result.OtherInstanceExists = make(map[string]struct{})
	result.OtherInstanceUnknown = make(map[string]struct{})
	if needs.OtherSeeding {
		result.OtherInstanceSeeding = make(map[string]struct{})
	}
	for _, i := range indexes {
		if ctx.Err() != nil {
			break
		}
		source := torrents[i].Torrent
		m := s.classifyCandidates(ctx, source, instanceID, picks[i], false, false, files)
		if m.unread {
			result.OtherInstanceUnknown[source.Hash] = struct{}{}
		}
		if m.matched {
			result.OtherInstanceExists[source.Hash] = struct{}{}
			if needs.OtherSeeding && m.seeding {
				result.OtherInstanceSeeding[source.Hash] = struct{}{}
			}
		}
	}
}

func otherSharedCandidates(
	instances []*models.Instance,
	torrents []qbittorrent.CrossInstanceTorrentView,
	picks [][]*candidatePick,
	otherIdx *matchIndex,
	others []qbittorrent.CrossInstanceTorrentView,
) ([][]*candidatePick, []crossPathGroup) {
	untrusted := func(p *candidatePick) bool {
		return !instanceHas(instances, p.entry.instanceID, models.CapabilityTrustedIdentity)
	}
	sharedPicks := make([][]*candidatePick, len(picks))
	for i := range picks {
		trusted := slices.DeleteFunc(slices.Clone(picks[i]), untrusted)
		sharedPicks[i] = addSizePicks(instances, trusted, otherIdx.bySize[searchSourceSize(torrents[i].Torrent)])
	}
	return sharedPicks, crossPathGroups(instances, torrents, others, func(string) bool { return true })
}

func (b *batchFiles) addOtherSharedResult(
	ctx context.Context,
	instanceID int,
	torrents []qbittorrent.CrossInstanceTorrentView,
	sharedPicks [][]*candidatePick,
	sharedGroups []crossPathGroup,
	offline []*models.Instance,
	result *CrossMatchResult,
) {
	result.OtherInstanceShared = make(map[string]struct{})
	result.OtherInstanceSharedUnknown = make(map[string]struct{})
	if sharedPicks != nil {
		b.addOtherShared(ctx, instanceID, torrents, sharedPicks, sharedGroups, result)
	}
	for _, inst := range offline {
		if models.FilesystemCapabilitiesOf(inst).Has(models.CapabilityTrustedIdentity) {
			result.OfflineLocalInstances = append(result.OfflineLocalInstances, inst.Name)
		}
	}
}

type batchFiles struct {
	svc                 *Service
	instances           []*models.Instance
	byKey               map[string]*batchFileData
	fetched             map[string]qbt.TorrentFiles
	links               map[string]*localMatchContext
	linkTiers           map[[2]string]localLinkResult
	folders             map[string]fsops.FileKey
	trustedIdentityOnly bool
	allPaths            bool
	otherSharedOnly     bool
	skipsGone           bool
	fetchedOnly         bool
}

type localLinkResult struct {
	tier string
	err  error
}

type batchFileData struct {
	data        sameDataFiles
	files       qbt.TorrentFiles
	wantedSizes map[int64]struct{}
	unread      error
}

func (d *batchFileData) wantedSizeSet() map[int64]struct{} {
	if d.wantedSizes == nil {
		sizes := make(map[int64]struct{}, len(d.files))
		for _, f := range d.files {
			if f.Priority != 0 {
				sizes[f.Size] = struct{}{}
			}
		}
		d.wantedSizes = sizes
	}
	return d.wantedSizes
}

var errNoFiles = errors.New("qBittorrent lists no files")

func (b *batchFiles) get(ctx context.Context, instanceID int, hash, savePath string) (batchFileData, bool) {
	data, ok := b.getByKey(ctx, torrentFileKey(instanceID, hash), instanceID, hash, savePath)
	return *data, ok
}

func (b *batchFiles) getByKey(ctx context.Context, key string, instanceID int, hash, savePath string) (*batchFileData, bool) {
	if data, ok := b.byKey[key]; ok {
		if savePath != "" && data.data.paths == nil && data.unread == nil {
			data.data = newSameDataFiles(savePath, data.files, normalizerForService(b.svc), b.allPaths)
		}
		return data, data.unread == nil
	}
	files, ok := b.fetched[key]
	var err error
	if !ok && !b.fetchedOnly {
		files, err = b.svc.getTorrentFilesCached(ctx, b.svc.syncManager, instanceID, hash)
		if err != nil {
			log.Debug().Err(err).Int("instanceID", instanceID).Str("hash", hash).
				Msg("crossseed: could not read the file list of a cross-match candidate")
		}
	}
	if err == nil && len(files) == 0 {
		err = errNoFiles
	}
	if err != nil {
		entry := &batchFileData{unread: err}
		b.byKey[key] = entry
		return entry, false
	}
	data := &batchFileData{data: newSameDataFiles(savePath, files, normalizerForService(b.svc), b.allPaths), files: files}
	b.byKey[key] = data
	return data, true
}

func (s *Service) selectAllCandidates(ctx context.Context, torrents []qbittorrent.CrossInstanceTorrentView, idx *matchIndex, sameInstance bool, reads localReads) [][]*candidatePick {
	picks := make([][]*candidatePick, len(torrents))
	for i := range torrents {
		if ctx.Err() != nil {
			break
		}
		source := torrents[i].Torrent
		picks[i] = s.selectCandidates(source, reads.read(s.matcher(), torrents[i].InstanceID, source), idx, sameInstance)
	}
	return picks
}

func (b *batchFiles) storeBatch(instanceID int, filesByHash map[string]qbt.TorrentFiles) {
	for hash, files := range filesByHash {
		key := cacheKeyForTorrentFiles(instanceID, hash)
		b.fetched[key] = files
		b.svc.torrentFilesCache.Delete(key)
	}
}

func (b *batchFiles) prefetch(ctx context.Context, sourceInstanceID int, sources []qbittorrent.CrossInstanceTorrentView, pathGroups [][]int, picksBySource ...[][]*candidatePick) {
	need := make(map[int]map[string]struct{})
	add := func(instanceID int, hash string) {
		if need[instanceID] == nil {
			need[instanceID] = make(map[string]struct{})
		}
		need[instanceID][hash] = struct{}{}
	}
	for _, group := range pathGroups {
		for _, i := range group {
			add(sourceInstanceID, sources[i].Hash)
		}
	}
	for _, picks := range picksBySource {
		for i, sourcePicks := range picks {
			if len(sourcePicks) == 0 || sources[i].ContentPath == "" {
				continue
			}
			add(sourceInstanceID, sources[i].Hash)
			for _, p := range sourcePicks {
				if p.entry.view.ContentPath != "" {
					add(p.entry.instanceID, p.entry.hash)
				}
			}
		}
	}

	for instanceID, hashSet := range need {
		hashes := slices.Collect(maps.Keys(hashSet))
		filesByHash, err := b.svc.syncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, qbittorrent.FileListRead{})
		if err != nil {
			log.Debug().Err(err).Int("instanceID", instanceID).Msg("crossseed: some cross-match file lists could not be read")
		}
		b.storeBatch(instanceID, filesByHash)
	}
}

func sharedPathGroups(torrents []qbittorrent.CrossInstanceTorrentView) [][]int {
	byContentPath := make(map[string][]int)
	bySavePath := make(map[string][]int)
	flatSavePaths := make(map[string]bool)
	for i := range torrents {
		contentPath := normalizePathForComparison(torrents[i].ContentPath)
		if contentPath == "" {
			continue
		}
		byContentPath[contentPath] = append(byContentPath[contentPath], i)
		if savePath := normalizePathForComparison(torrents[i].SavePath); savePath != "" {
			bySavePath[savePath] = append(bySavePath[savePath], i)
			if contentPath == savePath {
				flatSavePaths[savePath] = true
			}
		}
	}
	var groups [][]int
	for _, group := range byContentPath {
		if len(group) > 1 {
			groups = append(groups, group)
		}
	}
	for contentPath, group := range byContentPath {
		for inner, dir := contentPath, path.Dir(contentPath); dir != inner && dir != "." && dir != "/"; inner, dir = dir, path.Dir(dir) {
			if outer := byContentPath[dir]; len(outer) > 0 {
				groups = append(groups, slices.Concat(group, outer))
			}
		}
	}
	for savePath, group := range bySavePath {
		if len(group) > 1 && flatSavePaths[savePath] {
			groups = append(groups, group)
		}
	}
	return groups
}

type pickLinker struct {
	torrents     []qbittorrent.CrossInstanceTorrentView
	picks        [][]*candidatePick
	picked       map[int]map[string]struct{}
	needsSeeding bool
}

func (l *pickLinker) link(i, j int) {
	if i == j {
		return
	}
	have := l.picked[i]
	if have == nil {
		have = make(map[string]struct{}, len(l.picks[i])+1)
		for _, p := range l.picks[i] {
			have[p.entry.hash] = struct{}{}
		}
		l.picked[i] = have
	}
	entry := newCandidateEntry(&l.torrents[j], l.needsSeeding)
	if _, ok := have[entry.hash]; ok {
		return
	}
	have[entry.hash] = struct{}{}
	l.picks[i] = append(l.picks[i], &candidatePick{entry: entry})
}

func (l *pickLinker) linkAll(sharing []int) {
	for _, i := range sharing {
		for _, j := range sharing {
			l.link(i, j)
		}
	}
}

type contentSharing struct {
	torrents    []qbittorrent.CrossInstanceTorrentView
	hashes      map[string][]string
	parent      []int
	firstByPath map[string]int
}

func newContentSharing(torrents []qbittorrent.CrossInstanceTorrentView, capacity int) *contentSharing {
	c := &contentSharing{
		torrents:    torrents,
		hashes:      make(map[string][]string, capacity),
		firstByPath: make(map[string]int, capacity),
	}
	if capacity > 0 {
		c.parent = indexesOf(len(torrents))
	}
	return c
}

func (c *contentSharing) root(i int) int {
	for c.parent[i] != i {
		c.parent[i] = c.parent[c.parent[i]]
		i = c.parent[i]
	}
	return i
}

func (c *contentSharing) share(i, j int) {
	if c == nil || i == j {
		return
	}
	a, z := c.root(i), c.root(j)
	if a == z {
		return
	}
	c.parent[z] = a
	first, next := c.torrents[i].Hash, c.torrents[j].Hash
	c.hashes[first] = append(c.hashes[first], next)
	c.hashes[next] = append(c.hashes[next], first)
}

func (c *contentSharing) addPaths(i int, filePaths []string) {
	for _, p := range filePaths {
		if first, exists := c.firstByPath[p]; exists {
			c.share(first, i)
		} else {
			c.firstByPath[p] = i
		}
	}
}

func (c *contentSharing) sorted() map[string][]string {
	if c == nil {
		return nil
	}
	for _, hashes := range c.hashes {
		slices.Sort(hashes)
	}
	return c.hashes
}

func (b *batchFiles) readPathGroups(
	ctx context.Context,
	instanceID int,
	torrents []qbittorrent.CrossInstanceTorrentView,
	pathGroups [][]int,
	capacity int,
	content *contentSharing,
) (read map[int]bool, byPath map[string][]int) {
	read = make(map[int]bool, capacity)
	byPath = make(map[string][]int, capacity)
	for _, group := range pathGroups {
		for _, i := range group {
			if _, done := read[i]; done {
				continue
			}
			data, ok := b.get(ctx, instanceID, torrents[i].Hash, torrents[i].SavePath)
			read[i] = ok
			for p := range data.data.paths {
				byPath[p] = append(byPath[p], i)
			}
			if content != nil && ok {
				content.addPaths(i, data.data.filePaths)
			}
		}
	}
	return read, byPath
}

func (b *batchFiles) addSharedPathPicks(
	ctx context.Context,
	instanceID int,
	torrents []qbittorrent.CrossInstanceTorrentView,
	pathGroups [][]int,
	picks [][]*candidatePick,
	needs CrossMatchNeeds,
) map[string][]string {
	capacity := 0
	for _, group := range pathGroups {
		capacity = max(capacity, len(group))
	}
	var content *contentSharing
	if needs.SameContent {
		content = newContentSharing(torrents, capacity)
	}
	linker := &pickLinker{
		torrents:     torrents,
		picks:        picks,
		picked:       make(map[int]map[string]struct{}),
		needsSeeding: needs.SameSeeding,
	}

	read, byPath := b.readPathGroups(ctx, instanceID, torrents, pathGroups, capacity, content)
	for _, sharing := range byPath {
		linker.linkAll(sharing)
	}
	for _, group := range pathGroups {
		for _, i := range group {
			if read[i] {
				continue
			}
			for _, j := range group {
				linker.link(i, j)
				linker.link(j, i)
				content.share(i, j)
			}
		}
	}
	return content.sorted()
}

type folderEntry struct {
	folder fsops.FileKey
	name   string
}

type crossPathGroup struct {
	sources []int
	others  []*candidatePick
}

func crossPathGroups(instances []*models.Instance, torrents, others []qbittorrent.CrossInstanceTorrentView, isSelected func(hash string) bool) []crossPathGroup {
	all, sources := selectedAndTrustedOthers(instances, torrents, others, isSelected)
	var groups []crossPathGroup
	for _, members := range sharedPathGroups(all) {
		var group crossPathGroup
		for _, member := range members {
			if member < len(sources) {
				group.sources = append(group.sources, sources[member])
			} else {
				group.others = append(group.others, &candidatePick{entry: newCandidateEntry(&all[member], false)})
			}
		}
		if len(group.sources) > 0 && len(group.others) > 0 {
			groups = append(groups, group)
		}
	}
	return groups
}

func prefetchGroups(torrentCount int, groups []crossPathGroup) (sources [][]int, picks [][]*candidatePick) {
	if len(groups) == 0 {
		return nil, nil
	}
	picks = make([][]*candidatePick, torrentCount)
	for _, group := range groups {
		sources = append(sources, group.sources)
		first := group.sources[0]
		picks[first] = append(picks[first], group.others...)
	}
	return sources, picks
}

func (b *batchFiles) addOtherShared(
	ctx context.Context,
	instanceID int,
	torrents []qbittorrent.CrossInstanceTorrentView,
	picks [][]*candidatePick,
	groups []crossPathGroup,
	result *CrossMatchResult,
) {
	_, groupPicks := prefetchGroups(len(torrents), groups)
	entries, candidateRead := b.candidateFolderEntries(ctx, picks, groupPicks)
	readStatus := func(candidates []*candidatePick) (checked, unknown bool) {
		for _, p := range candidates {
			ok, read := candidateRead[cacheKeyForTorrentFiles(p.entry.instanceID, p.entry.hash)]
			checked = checked || read
			unknown = unknown || (read && !ok)
		}
		return checked, unknown
	}
	checked := make([]bool, len(torrents))
	unknown := make([]bool, len(torrents))
	for i := range picks {
		checked[i], unknown[i] = readStatus(picks[i])
	}
	for _, group := range groups {
		groupChecked, groupUnknown := readStatus(group.others)
		for _, i := range group.sources {
			checked[i] = checked[i] || groupChecked
			unknown[i] = unknown[i] || groupUnknown
		}
	}

	for i := range torrents {
		if ctx.Err() != nil {
			return
		}
		source := torrents[i].Torrent
		if !checked[i] || source.ContentPath == "" {
			continue
		}
		if unknown[i] {
			result.OtherInstanceSharedUnknown[source.Hash] = struct{}{}
		}
		folders, ok := b.readFolders(ctx, instanceID, source.Hash, source.SavePath)
		switch {
		case !ok:
			result.OtherInstanceSharedUnknown[source.Hash] = struct{}{}
		case sharesFolderEntry(folders, entries):
			result.OtherInstanceShared[source.Hash] = struct{}{}
		}
	}
}

func (b *batchFiles) candidateFolderEntries(ctx context.Context, picksBySource ...[][]*candidatePick) (entries map[folderEntry]struct{}, read map[string]bool) {
	entries = make(map[folderEntry]struct{})
	read = make(map[string]bool)
	for _, picks := range picksBySource {
		for _, sourcePicks := range picks {
			for _, p := range sourcePicks {
				c := p.entry
				key := cacheKeyForTorrentFiles(c.instanceID, c.hash)
				if _, done := read[key]; done || c.view.ContentPath == "" ||
					!instanceHas(b.instances, c.instanceID, models.CapabilityTrustedIdentity) {
					continue
				}
				folders, ok := b.readFolders(ctx, c.instanceID, c.hash, c.savePath)
				read[key] = ok
				for name, keys := range folders {
					for _, folder := range keys {
						entries[folderEntry{folder, name}] = struct{}{}
					}
				}
			}
		}
	}
	return entries, read
}

func (b *batchFiles) readFolders(ctx context.Context, instanceID int, hash, savePath string) (map[string][]fsops.FileKey, bool) {
	data, ok := b.get(ctx, instanceID, hash, savePath)
	if !ok {
		return nil, false
	}
	folders, err := b.folderEntries(ctx, instanceID, savePath, data.files)
	if err != nil {
		log.Debug().Err(err).Int("instanceID", instanceID).Str("hash", hash).
			Msg("crossseed: could not read the folders of a torrent for the shared file check")
		return nil, false
	}
	return folders, true
}

func sharesFolderEntry(folders map[string][]fsops.FileKey, entries map[folderEntry]struct{}) bool {
	for name, keys := range folders {
		for _, folder := range keys {
			if _, shared := entries[folderEntry{folder, name}]; shared {
				return true
			}
		}
	}
	return false
}

func (b *batchFiles) linkedTier(ctx context.Context, source *qbt.Torrent, sourceInstanceID int, c candidateEntry) localLinkResult {
	identity := models.CapabilityIdentity
	if b.trustedIdentityOnly {
		identity = models.CapabilityTrustedIdentity
	}
	candidateInstance := b.linkable(sourceInstanceID, c.instanceID, identity)
	if candidateInstance == nil {
		return localLinkResult{}
	}
	key := cacheKeyForTorrentFiles(sourceInstanceID, source.Hash)
	pair := [2]string{key, cacheKeyForTorrentFiles(c.instanceID, c.hash)}
	if pair[1] < pair[0] {
		pair[0], pair[1] = pair[1], pair[0]
	}
	if tier, ok := b.linkTiers[pair]; ok {
		return tier
	}
	matchCtx := b.linkContext(ctx, source, sourceInstanceID)
	tier := b.svc.localLinkedMatchType(matchCtx, candidateInstance, c.view)
	result := localLinkResult{tier: tier}
	if tier == "" {
		result.err = cmp.Or(matchCtx.sourceFilesErr, matchCtx.candidateFilesErr, matchCtx.verificationErr)
	}
	b.linkTiers[pair] = result
	return result
}

func (b *batchFiles) episodeTier(ctx context.Context, source *qbt.Torrent, sourceInstanceID int, sourceOf func() (batchFileData, error), c candidateEntry) (string, error) {
	candidateInstance := b.linkable(sourceInstanceID, c.instanceID, models.CapabilityTrustedIdentity)
	if candidateInstance == nil {
		return "", nil
	}
	matchCtx := b.linkContext(ctx, source, sourceInstanceID)
	backend, err := b.svc.placement.getBackendForInstance(ctx, c.instanceID, models.CapabilityTrustedIdentity)
	if err != nil {
		return "", fmt.Errorf("resolve filesystem backend for instance %d: %w", c.instanceID, err)
	}
	d := backend.Paths()
	content := d.Clean(d.FromSlash(c.view.ContentPath))
	if !d.IsAbs(content) {
		return "", nil
	}
	info, err := backend.Lstat(ctx, content)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return "", nil
	case err != nil:
		return "", fmt.Errorf("check the links of torrent %s: %w", c.hash, err)
	}
	key, ok := fsops.FileKeyOf(info.FileID, candidateInstance)
	if !ok || info.Nlinks < 2 {
		return "", nil
	}
	sourceData, err := sourceOf()
	if err != nil {
		return "", err
	}
	matchCtx.useSourceFiles(sourceData.files)
	ids := matchCtx.getSourceFileIDs()
	if err := cmp.Or(matchCtx.sourceFilesErr, matchCtx.sourceIDsErr); err != nil {
		return "", fmt.Errorf("check the links of torrent %s: %w", c.hash, err)
	}
	if _, shared := ids[key]; shared {
		return matchTypeHardlink, nil
	}
	return "", nil
}

func (b *batchFiles) linkable(sourceInstanceID, candidateInstanceID int, identity models.FilesystemCapability) *models.Instance {
	candidateInstance := instanceByID(b.instances, candidateInstanceID)
	if candidateInstance == nil || !models.FilesystemCapabilitiesOf(candidateInstance).Has(identity) ||
		!instanceHas(b.instances, sourceInstanceID, identity) {
		return nil
	}
	return candidateInstance
}

func (b *batchFiles) linkContext(ctx context.Context, source *qbt.Torrent, sourceInstanceID int) *localMatchContext {
	key := cacheKeyForTorrentFiles(sourceInstanceID, source.Hash)
	matchCtx, ok := b.links[key]
	if !ok {
		matchCtx = &localMatchContext{
			batchFiles:            b.fetched,
			ctx:                   ctx,
			svc:                   b.svc,
			sourceInstanceID:      sourceInstanceID,
			sourceInstance:        instanceByID(b.instances, sourceInstanceID),
			sourceHash:            source.Hash,
			sourceSavePath:        source.SavePath,
			sourceContentPath:     source.ContentPath,
			sourceHasFileIdentity: true,
			sourceLocal:           instanceIsLocal(b.instances, sourceInstanceID),
			trustedIdentityOnly:   b.trustedIdentityOnly,
		}
		b.links[key] = matchCtx
	}
	return matchCtx
}

func (s *Service) buildIndexFromViews(views []qbittorrent.CrossInstanceTorrentView, needsSeeding bool, reads localReads) *matchIndex {
	if len(views) == 0 {
		return nil
	}

	idx := newMatchIndex()
	for i := range views {
		view := &views[i]
		s.indexView(idx, view, needsSeeding, reads)
	}

	return idx
}

func newMatchIndex() *matchIndex {
	return &matchIndex{
		byName:       make(map[string][]candidateEntry),
		byTitleKey:   make(map[titleEpisodeKey][]*releaseCandidate),
		bySize:       make(map[int64][]*releaseCandidate),
		episodeFiles: make(map[titleSeasonKey][]*releaseCandidate),
	}
}

func (s *Service) buildOtherInstanceIndex(ctx context.Context, instances []*models.Instance, currentInstanceID int, needsSeeding bool, reads localReads) (idx *matchIndex, views []qbittorrent.CrossInstanceTorrentView, offline []*models.Instance) {
	idx = newMatchIndex()

	for _, inst := range instances {
		if inst.ID == currentInstanceID || !inst.IsActive {
			continue
		}
		if ctx.Err() != nil {
			break
		}

		instanceViews, err := s.syncManager.GetCachedInstanceTorrents(ctx, inst.ID)
		if err != nil {
			log.Debug().Err(err).Int("instanceID", inst.ID).Msg("crossseed: skipping instance for cross-instance matching")
			offline = append(offline, inst)
			continue
		}

		maps.Copy(reads, s.readLocalTorrents(ctx, inst.ID, viewTorrents(instanceViews)))
		for i := range instanceViews {
			s.indexView(idx, &instanceViews[i], needsSeeding, reads)
		}
		if views == nil {
			views = instanceViews
		} else {
			views = append(views, instanceViews...)
		}
	}

	if len(views) == 0 {
		return nil, nil, offline
	}
	return idx, views, offline
}

func (s *Service) indexView(idx *matchIndex, view *qbittorrent.CrossInstanceTorrentView, needsSeeding bool, reads localReads) {
	entry := newCandidateEntry(view, needsSeeding)

	name := normalizeLowerTrim(view.Name)
	if name != "" {
		idx.byName[name] = append(idx.byName[name], entry)
	}

	read := reads.read(s.matcher(), view.InstanceID, view.Torrent)
	candidate := &releaseCandidate{candidateEntry: entry, read: read}
	date := releaseDate(read.release)
	episodeFile := read.release.Series > 0 && read.release.Episode > 0 && releases.IsVideoExtension(strings.ToLower(path.Ext(view.Name)))
	for _, title := range s.matcher().titleKeys(read) {
		key := titleEpisodeKey{title: title, episode: read.release.Episode, date: date}
		idx.byTitleKey[key] = append(idx.byTitleKey[key], candidate)
		if date != 0 {
			key.date = anyDate
			idx.byTitleKey[key] = append(idx.byTitleKey[key], candidate)
		}
		if episodeFile {
			season := titleSeasonKey{title: title, season: read.release.Series}
			idx.episodeFiles[season] = append(idx.episodeFiles[season], candidate)
		}
	}
	if size := searchSourceSize(view.Torrent); size > 0 {
		idx.bySize[size] = append(idx.bySize[size], candidate)
	}
}

type indexMatch struct {
	matched          bool
	seeding          bool
	memberTags       []string
	unreadCandidates []string
	unread           bool
}

type candidatePick struct {
	entry         candidateEntry
	nameOrRelease string
	episodeFile   bool
}

func (s *Service) episodeFilesOf(pack *qbt.Torrent, packRead namedRelease, idx *matchIndex, picks []*candidatePick) []*candidatePick {
	if !isSeasonPack(packRead.release) {
		return picks
	}
	for _, title := range s.matcher().titleKeys(packRead) {
		for _, c := range idx.episodeFiles[titleSeasonKey{title: title, season: packRead.release.Series}] {
			if c.hash != pack.Hash && !inFolder(c.view.ContentPath, pack.ContentPath) &&
				!slices.ContainsFunc(picks, func(p *candidatePick) bool { return p.entry.key() == c.key() }) {
				picks = append(picks, &candidatePick{entry: c.candidateEntry, nameOrRelease: matchTypeRelease, episodeFile: true})
			}
		}
	}
	return picks
}

func inFolder(p, folder string) bool {
	p, folder = normalizePathForComparison(p), normalizePathForComparison(folder)
	rest, found := strings.CutPrefix(p, folder)
	return found && folder != "" && strings.HasPrefix(rest, "/")
}

type candidateSelection struct {
	sameInstance bool
	eitherWay    bool
	skip         func(candidateKey) bool
}

func (s *Service) selectCandidates(source *qbt.Torrent, sourceRead namedRelease, idx *matchIndex, sameInstance bool) []*candidatePick {
	return s.selectCandidatesWith(source, sourceRead, idx, candidateSelection{sameInstance: sameInstance})
}

func (s *Service) selectCandidatesWith(source *qbt.Torrent, sourceRead namedRelease, idx *matchIndex, sel candidateSelection) []*candidatePick {
	sourceHash := source.Hash
	skipped := func(c candidateKey) bool {
		return sel.sameInstance && c.hash == sourceHash || sel.skip != nil && sel.skip(c)
	}

	var picks []*candidatePick
	picked := make(map[candidateKey]struct{})
	add := func(c candidateEntry, nameOrRelease string) {
		if skipped(c.key()) {
			return
		}
		if _, ok := picked[c.key()]; ok {
			return
		}
		picked[c.key()] = struct{}{}
		picks = append(picks, &candidatePick{entry: c, nameOrRelease: nameOrRelease})
	}

	name := normalizeLowerTrim(source.Name)
	if name != "" {
		for _, c := range idx.byName[name] {
			add(c, matchTypeName)
		}
	}

	sourceDate := releaseDate(sourceRead.release)
	otherDate := 0
	if sourceDate == 0 {
		otherDate = anyDate
	}
	evaluated := make(map[*releaseCandidate]struct{})
	rejected := 0
	evaluate := func(c *releaseCandidate) {
		if _, done := evaluated[c]; done || skipped(c.key()) {
			return
		}
		if _, ok := picked[c.key()]; ok {
			return
		}
		evaluated[c] = struct{}{}
		verdict := s.candidateVerdict(source, sourceRead, c, sel.eitherWay)
		if verdict.Matched {
			add(c.candidateEntry, matchTypeRelease)
			return
		}
		if rejected++; rejected <= releaseRejectTraceLimit {
			log.Trace().Str("sourceTitle", source.Name).Str("candidateTitle", c.read.rawName).Str("reason", verdict.RejectReason).
				Msg("crossseed: release metadata candidate rejected")
		}
	}
	for _, title := range s.matcher().titleKeys(sourceRead) {
		for _, date := range [2]int{sourceDate, otherDate} {
			for _, c := range idx.byTitleKey[titleEpisodeKey{title: title, episode: sourceRead.release.Episode, date: date}] {
				evaluate(c)
			}
		}
	}
	for _, c := range idx.bySize[searchSourceSize(source)] {
		evaluate(c)
	}
	if rejected > releaseRejectTraceLimit {
		log.Trace().Str("sourceTitle", source.Name).Int("candidates", rejected-releaseRejectTraceLimit).
			Msg("crossseed: release metadata rejections not logged")
	}
	return picks
}

func (s *Service) candidateVerdict(source *qbt.Torrent, sourceRead namedRelease, c *releaseCandidate, eitherWay bool) matchVerdict {
	sourceSize, candidateSize := searchSourceSize(source), searchSourceSize(c.view.Torrent)
	verdict := s.matcher().matchVerdict(sourceRead, c.read, matchEvidence{SourceSize: sourceSize, CandidateSize: candidateSize}, localMatchPolicy)
	if !verdict.Matched && eitherWay {
		verdict = s.matcher().matchVerdict(c.read, sourceRead, matchEvidence{SourceSize: candidateSize, CandidateSize: sourceSize}, localMatchPolicy)
	}
	return verdict
}

func (s *Service) classifyCandidates(
	ctx context.Context,
	source *qbt.Torrent,
	sourceInstanceID int,
	picks []*candidatePick,
	sameInstance, collectTags bool,
	files *batchFiles,
) indexMatch {
	var result indexMatch
	if len(picks) == 0 || source.ContentPath == "" {
		return result
	}
	sourceOf := sync.OnceValues(func() (batchFileData, error) {
		data, ok := files.get(ctx, sourceInstanceID, source.Hash, matchSavePath(sameInstance, source.SavePath))
		if !ok {
			return data, fmt.Errorf("read the file list of torrent %s", source.Hash)
		}
		return data, nil
	})
	for _, p := range picks {
		c := p.entry
		if c.view.ContentPath == "" {
			continue
		}
		var match localLinkResult
		if p.episodeFile {
			match.tier, match.err = files.episodeTier(ctx, source, sourceInstanceID, sourceOf, c)
		} else {
			var read bool
			match, read = files.fileListTier(ctx, source, sourceInstanceID, sourceOf, p, sameInstance)
			if !read {
				result.unread = true
				if sameInstance {
					result.unreadCandidates = append(result.unreadCandidates, c.hash)
				}
				continue
			}
		}
		result.unread = result.unread || match.err != nil
		if match.tier == "" {
			continue
		}
		result.matched = true
		if c.seeding {
			result.seeding = true
		}
		if collectTags && c.tags != "" {
			result.memberTags = append(result.memberTags, c.tags)
		}
	}

	slices.Sort(result.memberTags)
	return result
}

func matchSavePath(sameInstance bool, savePath string) string {
	if sameInstance {
		return savePath
	}
	return ""
}

func (b *batchFiles) fileListTier(
	ctx context.Context,
	source *qbt.Torrent,
	sourceInstanceID int,
	sourceOf func() (batchFileData, error),
	p *candidatePick,
	sameInstance bool,
) (result localLinkResult, read bool) {
	c := p.entry
	sourceData, err := sourceOf()
	if err != nil {
		return localLinkResult{}, false
	}
	candidateData, ok := b.get(ctx, c.instanceID, c.hash, matchSavePath(sameInstance, c.savePath))
	if !ok {
		return localLinkResult{}, false
	}
	tier := localMatchTier(sameInstance, p.nameOrRelease, sourceData.data, candidateData.data, nil)
	if tier == "" && p.nameOrRelease != "" {
		return b.linkedTier(ctx, source, sourceInstanceID, c), true
	}
	return localLinkResult{tier: tier}, true
}

func isTorrentViewSeeding(view *qbittorrent.CrossInstanceTorrentView) bool {
	if view.Progress < 1.0 {
		return false
	}
	switch view.State {
	case qbt.TorrentStateUploading, qbt.TorrentStateStalledUp,
		qbt.TorrentStateQueuedUp, qbt.TorrentStateCheckingUp,
		qbt.TorrentStateForcedUp:
		return true
	case qbt.TorrentStateError, qbt.TorrentStateMissingFiles,
		qbt.TorrentStatePausedUp, qbt.TorrentStateStoppedUp,
		qbt.TorrentStateAllocating, qbt.TorrentStateDownloading,
		qbt.TorrentStateMetaDl, qbt.TorrentStateForcedMetaDl, qbt.TorrentStatePausedDl,
		qbt.TorrentStateStoppedDl, qbt.TorrentStateQueuedDl,
		qbt.TorrentStateStalledDl, qbt.TorrentStateCheckingDl,
		qbt.TorrentStateForcedDl, qbt.TorrentStateCheckingResumeData,
		qbt.TorrentStateMoving, qbt.TorrentStateUnknown:
		return false
	}
	return false
}
