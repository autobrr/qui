// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"maps"
	"slices"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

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
	var idx *matchIndex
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
		if l.indexDeferredSliceViews(idx, sliceIdx, reads) {
			epByTitle = nil
		}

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

func (l *copyGroupSearch) indexDeferredSliceViews(idx *matchIndex, sliceIdx []int, reads localReads) bool {
	indexed := false
	for _, i := range sliceIdx {
		if l.needsFiles[i] {
			l.svc.indexView(idx, &l.all[i], false, reads)
			indexed = true
		}
	}
	return indexed
}

func (l *copyGroupSearch) buildFullIndex(reads localReads, skip func(int) bool) *matchIndex {
	idx := newMatchIndex()
	for i := range l.all {
		if skip == nil || !skip(i) {
			l.svc.indexView(idx, &l.all[i], false, reads)
		}
	}
	return idx
}

func (l *copyGroupSearch) buildFilteredIndex(reads localReads) *matchIndex {
	m := l.svc.matcher()
	names := make(map[string]struct{}, len(l.changedIdx))
	sizes := make(map[int64]struct{}, len(l.changedIdx))
	titles := make(map[string]struct{}, len(l.changedIdx))
	for _, i := range l.changedIdx {
		v := &l.all[i]
		if name := normalizeLowerTrim(v.Name); name != "" {
			names[name] = struct{}{}
		}
		if size := searchSourceSize(v.Torrent); size > 0 {
			sizes[size] = struct{}{}
		}
		for _, title := range m.titleKeys(reads.read(m, v.InstanceID, v.Torrent)) {
			titles[title] = struct{}{}
		}
	}
	near := func(v *qbittorrent.CrossInstanceTorrentView) bool {
		if _, ok := names[normalizeLowerTrim(v.Name)]; ok {
			return true
		}
		if _, ok := sizes[searchSourceSize(v.Torrent)]; ok {
			return true
		}
		return slices.ContainsFunc(m.titleKeys(reads.read(m, v.InstanceID, v.Torrent)), func(title string) bool {
			_, ok := titles[title]
			return ok
		})
	}
	idx := newMatchIndex()
	for i := range l.all {
		if v := &l.all[i]; l.changed[i] || near(v) {
			l.svc.indexView(idx, v, false, reads)
		}
	}
	return idx
}

func (l *copyGroupSearch) selectSliceCandidates(
	ctx context.Context,
	idx *matchIndex,
	reads localReads,
	sliceIdx []int,
	active, processed []bool,
) [][]*candidatePick {
	picks := make([][]*candidatePick, len(l.all))
	m := l.svc.matcher()
	for _, i := range sliceIdx {
		if ctx.Err() != nil {
			break
		}
		needsFiles := l.needsFiles[i]
		skip := func(c candidateKey) bool {
			ci := l.places[c]
			return ci == i || active[ci] && ci < i || processed != nil && processed[ci] && !needsFiles
		}
		source := l.all[i].Torrent
		picks[i] = l.svc.selectCandidatesWith(source, reads.read(m, l.all[i].InstanceID, source), idx,
			candidateSelection{eitherWay: true, skip: skip})
	}
	return picks
}

func (l *copyGroupSearch) addPackPicksForSlice(
	idx *matchIndex,
	reads localReads,
	sliceIdx []int,
	active, processed []bool,
	picks [][]*candidatePick,
	epByTitlePtr *map[string][]titleEpisodeKey,
) {
	m := l.svc.matcher()
	policy := localMatchPolicy
	policy.IndividualEpisodes = true
	picked := map[[2]int]struct{}{}
	var changedPacks []int
	changedPackTitles := map[string]struct{}{}

	for _, i := range sliceIdx {
		v := &l.all[i]
		read := reads.read(m, v.InstanceID, v.Torrent)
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
	idx *matchIndex,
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

func buildEpisodeKeysByTitle(idx *matchIndex) map[string][]titleEpisodeKey {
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
	idx *matchIndex,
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
	idx *matchIndex,
	reads localReads,
	p int,
	active, processed []bool,
	epByTitle map[string][]titleEpisodeKey,
	policy matchPolicy,
	picked map[[2]int]struct{},
	picks [][]*candidatePick,
) {
	v := &l.all[p]
	pRead := reads.read(m, v.InstanceID, v.Torrent)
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
	idx *matchIndex,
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
