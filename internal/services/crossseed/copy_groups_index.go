// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"maps"
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/releases"
	"github.com/autobrr/qui/pkg/stringutils"
)

type copyGroupIndex struct {
	byName      map[string][]candidateEntry
	byTitleKey  map[titleEpisodeKey][]*releaseCandidate
	bySize      map[int64][]*releaseCandidate
	hasEpisodes bool
}

func newCopyGroupIndex(capHint int) *copyGroupIndex {
	return &copyGroupIndex{
		byName:     make(map[string][]candidateEntry, capHint),
		byTitleKey: make(map[titleEpisodeKey][]*releaseCandidate, capHint),
		bySize:     make(map[int64][]*releaseCandidate, capHint),
	}
}

func (l *copyGroupSearch) buildSlices(allPathGroups [][][]int, size int) [][]int {
	byName := func(a, b int) int {
		va, vb := l.all[a], l.all[b]
		return cmp.Or(cmp.Compare(va.Name, vb.Name), cmp.Compare(va.InstanceID, vb.InstanceID), cmp.Compare(va.Hash, vb.Hash))
	}
	var sets [][]int
	for n, instance := range l.instances {
		count := instance.hi - instance.lo
		parent := make([]int, count)
		for i := range parent {
			parent[i] = i
		}
		root := func(i int) int {
			for parent[i] != i {
				parent[i] = parent[parent[i]]
				i = parent[i]
			}
			return i
		}
		for _, group := range allPathGroups[n] {
			first := -1
			for _, i := range group {
				if !l.changed[instance.lo+i] {
					continue
				}
				if first == -1 {
					first = root(i)
					continue
				}
				parent[root(i)] = first
			}
		}
		members := map[int][]int{}
		for i := range count {
			globalIdx := instance.lo + i
			if l.changed[globalIdx] {
				members[root(i)] = append(members[root(i)], globalIdx)
			}
		}
		for _, set := range members {
			slices.SortFunc(set, byName)
		}
		sets = slices.AppendSeq(sets, maps.Values(members))
	}
	slices.SortFunc(sets, func(a, b []int) int { return byName(a[0], b[0]) })

	var all [][]int
	var slice []int
	for _, set := range sets {
		slice = append(slice, set...)
		if len(slice) >= size {
			all, slice = append(all, slice), nil
		}
	}
	if len(slice) > 0 {
		all = append(all, slice)
	}
	return all
}

func (l *copyGroupSearch) runSlices(
	ctx context.Context,
	allPathGroups [][][]int,
	slicesList [][]int,
	rules []models.CategoryMappingRule,
	reads localReads,
	nextSlice func(),
) ([][2]string, [][2]string, map[string][]int64, error) {
	if len(slicesList) == 1 {
		return l.runSingleSlice(ctx, allPathGroups, slicesList[0], rules, reads)
	}
	return l.runMultipleSlices(ctx, allPathGroups, slicesList, rules, reads, nextSlice)
}

func (l *copyGroupSearch) runSingleSlice(
	ctx context.Context,
	pathGroups [][][]int,
	sliceIdx []int,
	rules []models.CategoryMappingRule,
	reads localReads,
) ([][2]string, [][2]string, map[string][]int64, error) {
	if err := l.readSliceNamesAndPathGroups(ctx, sliceIdx, pathGroups); err != nil {
		return nil, nil, nil, err
	}
	l.recordSliceFileReads(sliceIdx, rules, reads)
	var idx *copyGroupIndex
	if l.last != nil && len(sliceIdx) < len(l.all)/4 {
		idx = l.buildFilteredIndex(reads)
	} else {
		idx = l.buildFullIndex(reads, nil)
	}
	picks := l.selectSliceCandidates(ctx, idx, reads, sliceIdx, l.changed, nil)
	if err := ctx.Err(); err != nil {
		return nil, nil, nil, err
	}
	l.addSliceSharedPathPicks(ctx, pathGroups, picks)
	l.addPackPicksForSlice(idx, reads, sliceIdx, l.changed, nil, picks, nil)
	if err := l.readPicks(ctx, picks, l.changed); err != nil {
		return nil, nil, nil, err
	}
	var newPairs, newShared [][2]string
	newSizes := map[string][]int64{}
	if err := l.appendSliceLinks(ctx, picks, &newPairs, &newShared, newSizes); err != nil {
		return nil, nil, nil, err
	}
	l.recordSliceFailures()
	return newPairs, newShared, newSizes, nil
}

func (l *copyGroupSearch) runMultipleSlices(
	ctx context.Context,
	allPathGroups [][][]int,
	slicesList [][]int,
	rules []models.CategoryMappingRule,
	reads localReads,
	nextSlice func(),
) ([][2]string, [][2]string, map[string][]int64, error) {
	idx := l.buildFullIndex(reads, func(i int) bool { return l.changed[i] && l.needsFiles[i] })
	active := make([]bool, len(l.all))
	processed := make([]bool, len(l.all))
	var newPairs, newShared [][2]string
	newSizes := map[string][]int64{}
	var epByTitle map[string][]titleEpisodeKey

	for n, sliceIdx := range slicesList {
		if n > 0 {
			l.resetSliceFiles()
			if nextSlice != nil {
				nextSlice()
			}
		}
		for _, i := range sliceIdx {
			active[i] = true
		}
		slicePathGroups := l.filterPathGroups(allPathGroups, active)
		if err := l.readSliceNamesAndPathGroups(ctx, sliceIdx, slicePathGroups); err != nil {
			return nil, nil, nil, err
		}
		l.recordSliceFileReads(sliceIdx, rules, reads)
		l.indexDeferredSliceViews(idx, sliceIdx, reads, epByTitle)

		picks := l.selectSliceCandidates(ctx, idx, reads, sliceIdx, active, processed)
		if err := ctx.Err(); err != nil {
			return nil, nil, nil, err
		}
		l.addSliceSharedPathPicks(ctx, slicePathGroups, picks)
		l.addPackPicksForSlice(idx, reads, sliceIdx, active, processed, picks, &epByTitle)
		if err := l.readPicks(ctx, picks, active); err != nil {
			return nil, nil, nil, err
		}
		if err := l.appendSliceLinks(ctx, picks, &newPairs, &newShared, newSizes); err != nil {
			return nil, nil, nil, err
		}
		l.recordSliceFailures()
		for _, i := range sliceIdx {
			active[i] = false
			processed[i] = true
		}
	}
	return newPairs, newShared, newSizes, nil
}

func (l *copyGroupSearch) resetSliceFiles() {
	clear(l.held.fetched)
	clear(l.held.byKey)
	clear(l.asked)
}

func (l *copyGroupSearch) recordSliceFailures() {
	for i, asked := range l.asked {
		if asked && len(l.held.fetched[l.keys[i]]) == 0 {
			l.failed[i] = true
		}
	}
}

func (l *copyGroupSearch) filterPathGroups(allPathGroups [][][]int, active []bool) [][][]int {
	filtered := make([][][]int, len(l.instances))
	for n, instance := range l.instances {
		for _, group := range allPathGroups[n] {
			if slices.ContainsFunc(group, func(i int) bool { return active[instance.lo+i] }) {
				filtered[n] = append(filtered[n], slices.Clone(group))
			}
		}
	}
	return filtered
}

func (l *copyGroupSearch) indexDeferredSliceViews(idx *copyGroupIndex, sliceIdx []int, reads localReads, epByTitle map[string][]titleEpisodeKey) {
	m := l.svc.matcher()
	for _, i := range sliceIdx {
		if !l.needsFiles[i] {
			continue
		}
		l.indexCopyGroupView(m, idx, &l.all[i], reads, epByTitle)
	}
}

func (l *copyGroupSearch) buildFullIndex(reads localReads, skip func(int) bool) *copyGroupIndex {
	idx := newCopyGroupIndex(len(l.all))
	m := l.svc.matcher()
	for i := range l.all {
		if skip != nil && skip(i) {
			continue
		}
		l.indexCopyGroupView(m, idx, &l.all[i], reads, nil)
	}
	return idx
}

func (l *copyGroupSearch) buildFilteredIndex(reads localReads) *copyGroupIndex {
	m := l.svc.matcher()
	n := len(l.changedIdx)
	wantNames := make(map[string]struct{}, n)
	wantSizes := make(map[int64]struct{}, n)
	wantTitles := make(map[string]struct{}, n)
	for _, i := range l.changedIdx {
		v := &l.all[i]
		if name := normalizeLowerTrim(v.Name); name != "" {
			wantNames[name] = struct{}{}
		}
		if size := searchSourceSize(v.Torrent); size > 0 {
			wantSizes[size] = struct{}{}
		}
		read := readTorrent(m, reads, v.InstanceID, v.Torrent)
		for _, title := range m.titleKeys(read) {
			wantTitles[title] = struct{}{}
		}
	}

	idx := newCopyGroupIndex(n)
	var titleBuf [8]string
	for i := range l.all {
		v := &l.all[i]
		if l.changed[i] {
			l.indexCopyGroupView(m, idx, v, reads, nil)
			continue
		}
		l.indexMatchingUnchangedView(m, idx, v, reads, wantNames, wantSizes, wantTitles, titleBuf[:0])
	}
	return idx
}

func (l *copyGroupSearch) indexMatchingUnchangedView(
	m matcher,
	idx *copyGroupIndex,
	v *qbittorrent.CrossInstanceTorrentView,
	reads localReads,
	wantNames map[string]struct{},
	wantSizes map[int64]struct{},
	wantTitles map[string]struct{},
	titleBuf []string,
) {
	name := normalizeLowerTrim(v.Name)
	_, matchName := wantNames[name]
	size := searchSourceSize(v.Torrent)
	_, matchSize := wantSizes[size]
	read := readTorrent(m, reads, v.InstanceID, v.Torrent)
	matchedTitles := m.matchingTitleKeys(titleBuf, read, wantTitles)
	if !matchName && !matchSize && len(matchedTitles) == 0 {
		return
	}
	entry := newCandidateEntry(v, false)
	if matchName {
		idx.byName[name] = append(idx.byName[name], entry)
	}
	if !matchSize && len(matchedTitles) == 0 {
		return
	}
	candidate := &releaseCandidate{candidateEntry: entry, read: read}
	if matchSize {
		idx.bySize[size] = append(idx.bySize[size], candidate)
	}
	if len(matchedTitles) == 0 {
		return
	}
	date := releaseDate(read.release)
	ep := read.release.Episode
	if ep > 0 {
		idx.hasEpisodes = true
	}
	for _, title := range matchedTitles {
		key := titleEpisodeKey{title: title, episode: ep, date: date}
		idx.byTitleKey[key] = append(idx.byTitleKey[key], candidate)
		if date != 0 {
			key.date = anyDate
			idx.byTitleKey[key] = append(idx.byTitleKey[key], candidate)
		}
	}
}

func (l *copyGroupSearch) indexCopyGroupView(m matcher, idx *copyGroupIndex, view *qbittorrent.CrossInstanceTorrentView, reads localReads, epByTitle map[string][]titleEpisodeKey) {
	entry := newCandidateEntry(view, false)
	if name := normalizeLowerTrim(view.Name); name != "" {
		idx.byName[name] = append(idx.byName[name], entry)
	}
	read := readTorrent(m, reads, view.InstanceID, view.Torrent)
	candidate := &releaseCandidate{candidateEntry: entry, read: read}
	date := releaseDate(read.release)
	ep := read.release.Episode
	if ep > 0 {
		idx.hasEpisodes = true
	}
	for _, title := range m.titleKeys(read) {
		key := titleEpisodeKey{title: title, episode: ep, date: date}
		addTitleKeyEntry(idx, key, candidate, epByTitle)
		if date != 0 {
			key.date = anyDate
			addTitleKeyEntry(idx, key, candidate, epByTitle)
		}
	}
	if size := searchSourceSize(view.Torrent); size > 0 {
		idx.bySize[size] = append(idx.bySize[size], candidate)
	}
}

func addTitleKeyEntry(idx *copyGroupIndex, key titleEpisodeKey, candidate *releaseCandidate, epByTitle map[string][]titleEpisodeKey) {
	existed := len(idx.byTitleKey[key]) > 0
	idx.byTitleKey[key] = append(idx.byTitleKey[key], candidate)
	if epByTitle != nil && key.episode != 0 && !existed {
		epByTitle[key.title] = append(epByTitle[key.title], key)
	}
}

func readTorrent(m matcher, reads localReads, instanceID int, torrent *qbt.Torrent) namedRelease {
	if len(reads) == 0 {
		return m.readName(torrent.Name)
	}
	return reads.read(m, instanceID, torrent)
}

func (m matcher) matchingTitleKeys(dst []string, read namedRelease, want map[string]struct{}) []string {
	if len(want) == 0 {
		return dst
	}
	var buf [8]string
	titles := append(m.appendReleaseTitles(buf[:0], read.release, read.rawName), numeralFreeTitle(read.release))
	if read.unresolvedSeason() {
		titles = append(titles, releases.SeasonAsTitle(read.release).Title)
	}
	for _, title := range titles {
		if title == "" {
			continue
		}
		key := stringutils.NormalizeForMatching(title)
		if key == "" {
			continue
		}
		if _, ok := want[key]; ok && !slices.Contains(dst, key) {
			dst = append(dst, key)
		}
	}
	return dst
}

func (l *copyGroupSearch) selectSliceCandidates(
	ctx context.Context,
	idx *copyGroupIndex,
	reads localReads,
	sliceIdx []int,
	active, processed []bool,
) [][]*candidatePick {
	picks := make([][]*candidatePick, len(l.all))
	m := l.svc.matcher()
	picked := make(map[candidateKey]struct{})
	evaluated := make(map[*releaseCandidate]struct{})
	for _, i := range sliceIdx {
		if ctx.Err() != nil {
			break
		}
		clear(picked)
		clear(evaluated)
		picks[i] = l.selectOneCandidate(m, i, reads, idx, active, processed, picked, evaluated)
	}
	return picks
}

func (l *copyGroupSearch) selectOneCandidate(
	m matcher,
	i int,
	reads localReads,
	idx *copyGroupIndex,
	active, processed []bool,
	picked map[candidateKey]struct{},
	evaluated map[*releaseCandidate]struct{},
) []*candidatePick {
	sourceView := &l.all[i]
	source := sourceView.Torrent
	sourceRead := readTorrent(m, reads, sourceView.InstanceID, source)
	sourceSize := searchSourceSize(source)
	needsFiles := l.needsFiles[i]

	var picks []*candidatePick
	skipCandidate := func(ci int) bool {
		if ci == i {
			return true
		}
		if active[ci] && ci < i {
			return true
		}
		return processed != nil && processed[ci] && !needsFiles
	}
	add := func(c candidateEntry, nameOrRelease string) {
		key := c.key()
		if _, ok := picked[key]; ok {
			return
		}
		if skipCandidate(l.places[key]) {
			return
		}
		picked[key] = struct{}{}
		picks = append(picks, &candidatePick{entry: c, nameOrRelease: nameOrRelease})
	}

	if name := normalizeLowerTrim(source.Name); name != "" {
		for _, c := range idx.byName[name] {
			add(c, matchTypeName)
		}
	}

	sourceDate := releaseDate(sourceRead.release)
	otherDate := 0
	if sourceDate == 0 {
		otherDate = anyDate
	}
	evaluate := func(c *releaseCandidate) {
		if _, done := evaluated[c]; done {
			return
		}
		evaluated[c] = struct{}{}
		key := c.key()
		if _, ok := picked[key]; ok {
			return
		}
		if skipCandidate(l.places[key]) {
			return
		}
		candidateSize := searchSourceSize(c.view.Torrent)
		if m.matchVerdict(sourceRead, c.read, matchEvidence{SourceSize: sourceSize, CandidateSize: candidateSize}, localMatchPolicy).Matched ||
			m.matchVerdict(c.read, sourceRead, matchEvidence{SourceSize: candidateSize, CandidateSize: sourceSize}, localMatchPolicy).Matched {
			picked[key] = struct{}{}
			picks = append(picks, &candidatePick{entry: c.candidateEntry, nameOrRelease: matchTypeRelease})
		}
	}
	for _, title := range m.titleKeys(sourceRead) {
		for _, date := range [2]int{sourceDate, otherDate} {
			for _, c := range idx.byTitleKey[titleEpisodeKey{title: title, episode: sourceRead.release.Episode, date: date}] {
				evaluate(c)
			}
		}
	}
	for _, c := range idx.bySize[sourceSize] {
		evaluate(c)
	}
	return picks
}

func (l *copyGroupSearch) addPackPicksForSlice(
	idx *copyGroupIndex,
	reads localReads,
	sliceIdx []int,
	active, processed []bool,
	picks [][]*candidatePick,
	epByTitlePtr *map[string][]titleEpisodeKey,
) {
	if !idx.hasEpisodes {
		return
	}
	m := l.svc.matcher()
	policy := localMatchPolicy
	policy.IndividualEpisodes = true
	picked := map[[2]int]struct{}{}
	var changedPacks []int
	changedPackTitles := map[string]struct{}{}

	for _, i := range sliceIdx {
		v := &l.all[i]
		read := readTorrent(m, reads, v.InstanceID, v.Torrent)
		switch {
		case isTVEpisode(read.release):
			l.addPacksForEpisode(m, idx, i, read, policy, processed, picked, picks)
		case isTVSeasonPack(read.release):
			changedPacks = append(changedPacks, i)
			for _, title := range m.titleKeys(read) {
				changedPackTitles[title] = struct{}{}
			}
		}
	}
	if len(changedPacks) == 0 {
		return
	}
	if epByTitlePtr != nil {
		if *epByTitlePtr == nil {
			*epByTitlePtr = buildEpisodeKeysByTitle(idx)
		}
		l.addEpisodesForChangedPacksFromMap(m, idx, reads, changedPacks, active, processed, *epByTitlePtr, policy, picked, picks)
		return
	}
	l.addEpisodesForChangedPacksScan(m, idx, active, processed, changedPackTitles, policy, picked, picks)
}

func (l *copyGroupSearch) addPacksForEpisode(
	m matcher,
	idx *copyGroupIndex,
	e int,
	eRead namedRelease,
	policy matchPolicy,
	processed []bool,
	picked map[[2]int]struct{},
	picks [][]*candidatePick,
) {
	eDate := releaseDate(eRead.release)
	dates := []int{eDate}
	if eDate != 0 {
		dates = append(dates, anyDate)
	}
	needsFiles := l.needsFiles[e]
	for _, title := range m.titleKeys(eRead) {
		for _, d := range dates {
			for _, pack := range idx.byTitleKey[titleEpisodeKey{title: title, date: d}] {
				p := l.places[pack.key()]
				if processed != nil && processed[p] && !needsFiles {
					continue
				}
				if _, done := picked[[2]int{e, p}]; done {
					continue
				}
				picked[[2]int{e, p}] = struct{}{}
				if isTVSeasonPack(pack.read.release) && m.matchVerdict(pack.read, eRead, matchEvidence{}, policy).Matched {
					picks[e] = append(picks[e], &candidatePick{entry: pack.candidateEntry})
				}
			}
		}
	}
}

func buildEpisodeKeysByTitle(idx *copyGroupIndex) map[string][]titleEpisodeKey {
	epByTitle := map[string][]titleEpisodeKey{}
	for key := range idx.byTitleKey {
		if key.episode != 0 {
			epByTitle[key.title] = append(epByTitle[key.title], key)
		}
	}
	return epByTitle
}

func (l *copyGroupSearch) addEpisodesForChangedPacksFromMap(
	m matcher,
	idx *copyGroupIndex,
	reads localReads,
	changedPacks []int,
	active, processed []bool,
	epByTitle map[string][]titleEpisodeKey,
	policy matchPolicy,
	picked map[[2]int]struct{},
	picks [][]*candidatePick,
) {
	for _, p := range changedPacks {
		l.addEpisodesForPack(m, idx, reads, p, active, processed, epByTitle, policy, picked, picks)
	}
}

func (l *copyGroupSearch) addEpisodesForPack(
	m matcher,
	idx *copyGroupIndex,
	reads localReads,
	p int,
	active, processed []bool,
	epByTitle map[string][]titleEpisodeKey,
	policy matchPolicy,
	picked map[[2]int]struct{},
	picks [][]*candidatePick,
) {
	v := &l.all[p]
	pRead := readTorrent(m, reads, v.InstanceID, v.Torrent)
	pDate := releaseDate(pRead.release)
	needsFiles := l.needsFiles[p]
	packEntry := newCandidateEntry(v, false)
	for _, title := range m.titleKeys(pRead) {
		for _, key := range epByTitle[title] {
			if key.date != pDate && (pDate == 0 || key.date != anyDate) {
				continue
			}
			l.addPackEpisodes(m, idx.byTitleKey[key], p, pRead, packEntry, needsFiles, active, processed, policy, picked, picks)
		}
	}
}

func (l *copyGroupSearch) addPackEpisodes(
	m matcher,
	episodes []*releaseCandidate,
	p int,
	pRead namedRelease,
	packEntry candidateEntry,
	needsFiles bool,
	active, processed []bool,
	policy matchPolicy,
	picked map[[2]int]struct{},
	picks [][]*candidatePick,
) {
	for _, episode := range episodes {
		e := l.places[episode.key()]
		if active[e] || (processed != nil && processed[e] && !needsFiles) {
			continue
		}
		if _, done := picked[[2]int{e, p}]; done {
			continue
		}
		picked[[2]int{e, p}] = struct{}{}
		if isTVEpisode(episode.read.release) && m.matchVerdict(pRead, episode.read, matchEvidence{}, policy).Matched {
			picks[e] = append(picks[e], &candidatePick{entry: packEntry})
		}
	}
}

func (l *copyGroupSearch) addEpisodesForChangedPacksScan(
	m matcher,
	idx *copyGroupIndex,
	active, processed []bool,
	changedPackTitles map[string]struct{},
	policy matchPolicy,
	picked map[[2]int]struct{},
	picks [][]*candidatePick,
) {
	for key, episodes := range idx.byTitleKey {
		if key.episode == 0 {
			continue
		}
		if _, ok := changedPackTitles[key.title]; !ok {
			continue
		}
		packs := idx.byTitleKey[titleEpisodeKey{title: key.title, date: key.date}]
		for _, pack := range packs {
			p := l.places[pack.key()]
			if !active[p] || !isTVSeasonPack(pack.read.release) {
				continue
			}
			needsFiles := l.needsFiles[p]
			for _, episode := range episodes {
				e := l.places[episode.key()]
				if active[e] || (processed != nil && processed[e] && !needsFiles) {
					continue
				}
				if _, done := picked[[2]int{e, p}]; done {
					continue
				}
				picked[[2]int{e, p}] = struct{}{}
				if isTVEpisode(episode.read.release) && m.matchVerdict(pack.read, episode.read, matchEvidence{}, policy).Matched {
					picks[e] = append(picks[e], &candidatePick{entry: pack.candidateEntry})
				}
			}
		}
	}
}
