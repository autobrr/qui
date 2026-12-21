// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"iter"
	"maps"
	"slices"
	"strconv"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type CopyGroup struct {
	ID      uint64
	Members []qbittorrent.CopyGroupMember
}

type CopyGroupFiles func(ctx context.Context, instanceID int, torrents []qbittorrent.CrossInstanceTorrentView) (map[string]qbt.TorrentFiles, error)

type CopyLinks struct {
	prints map[string]copyGroupsPrint
	pairs  [][2]string
	shared [][2]string
	sizes  map[string][]int64
	parts  map[int]map[string][]qbittorrent.SharedPart
	reads  localReads
}

func (l *CopyLinks) without(keys iter.Seq[string]) *CopyLinks {
	if l == nil {
		return nil
	}
	next := &CopyLinks{prints: maps.Clone(l.prints), pairs: l.pairs, shared: l.shared, sizes: l.sizes, reads: l.reads}
	for key := range keys {
		delete(next.prints, key)
	}
	return next
}

func (l *CopyLinks) forInstance(instanceID int) *CopyLinks {
	if l == nil {
		return nil
	}
	prefix := strconv.Itoa(instanceID) + "|"
	out := &CopyLinks{
		prints: make(map[string]copyGroupsPrint, len(l.prints)),
		sizes:  make(map[string][]int64, len(l.sizes)),
		reads:  make(localReads, len(l.reads)),
	}
	for k, v := range l.prints {
		if strings.HasPrefix(k, prefix) {
			out.prints[k] = v
		}
	}
	for _, pair := range l.pairs {
		if strings.HasPrefix(pair[0], prefix) && strings.HasPrefix(pair[1], prefix) {
			out.pairs = append(out.pairs, pair)
		}
	}
	for _, pair := range l.shared {
		if strings.HasPrefix(pair[0], prefix) && strings.HasPrefix(pair[1], prefix) {
			out.shared = append(out.shared, pair)
		}
	}
	for k, v := range l.sizes {
		if strings.HasPrefix(k, prefix) {
			out.sizes[k] = v
		}
	}
	for k, v := range l.reads {
		if strings.HasPrefix(k, prefix) {
			out.reads[k] = v
		}
	}
	return out
}

func torrentFileKey(instanceID int, hash string) string {
	if hash == "" {
		return ""
	}
	return strconv.Itoa(instanceID) + "|" + hash
}

func (s *Service) FindCopyGroups(
	ctx context.Context,
	torrents map[int][]qbittorrent.CrossInstanceTorrentView,
	read CopyGroupFiles,
	last *CopyLinks,
	rules []models.CategoryMappingRule,
	key []byte,
) ([]CopyGroup, *CopyLinks, error) {
	return s.findCopyGroups(ctx, torrents, read, last, rules, key, 0, nil)
}

func (s *Service) findCopyGroups(
	ctx context.Context,
	torrents map[int][]qbittorrent.CrossInstanceTorrentView,
	read CopyGroupFiles,
	last *CopyLinks,
	rules []models.CategoryMappingRule,
	key []byte,
	sliceFrom int,
	nextSlice func(),
) ([]CopyGroup, *CopyLinks, error) {
	search := newCopyGroupSearch(s, torrents, read, last)
	if len(search.all) == 0 {
		return nil, search.links(nil, nil, nil, nil, make(localReads)), nil
	}
	reads := search.unchangedFileReads()
	if len(search.changedIdx) == 0 {
		roots, pairs, shared := search.finishLinks(nil, nil)
		return copyGroupsOf(search.all, roots, key), search.links(roots, pairs, shared, nil, reads), nil
	}
	search.initPlaces()
	allPathGroups := search.changedPathGroups()
	slicesList := [][]int{search.changedIdx}
	if sliceFrom > 0 && len(search.changedIdx) > sliceFrom {
		size := (len(search.changedIdx) + copyGroupsSlices - 1) / copyGroupsSlices
		slicesList = search.buildSlices(allPathGroups, size)
	}
	newPairs, newShared, newSizes, err := search.runSlices(ctx, allPathGroups, slicesList, rules, reads, nextSlice)
	if err != nil {
		return nil, nil, err
	}
	roots, pairs, shared := search.finishLinks(newPairs, newShared)
	return copyGroupsOf(search.all, roots, key), search.links(roots, pairs, shared, newSizes, reads), nil
}

type copyGroupSearch struct {
	svc        *Service
	all        []qbittorrent.CrossInstanceTorrentView
	instances  []copyGroupInstance
	keys       []string
	index      map[string]int
	places     map[candidateKey]int
	held       *batchFiles
	read       CopyGroupFiles
	asked      []bool
	failed     []bool
	last       *CopyLinks
	prints     []copyGroupsPrint
	changed    []bool
	changedIdx []int
	needsFiles []bool
}

type copyGroupInstance struct {
	id, lo, hi int
}

func newCopyGroupSearch(s *Service, torrents map[int][]qbittorrent.CrossInstanceTorrentView, read CopyGroupFiles, last *CopyLinks) *copyGroupSearch {
	l := &copyGroupSearch{svc: s, read: read, last: last}
	total := 0
	ids := slices.Sorted(maps.Keys(torrents))
	for _, id := range ids {
		total += len(torrents[id])
	}
	l.instances = make([]copyGroupInstance, 0, len(ids))
	l.all = make([]qbittorrent.CrossInstanceTorrentView, 0, total)
	for _, id := range ids {
		list := torrents[id]
		l.instances = append(l.instances, copyGroupInstance{id: id, lo: len(l.all), hi: len(l.all) + len(list)})
		l.all = append(l.all, list...)
	}
	l.asked = make([]bool, len(l.all))
	l.failed = make([]bool, len(l.all))
	l.keys = make([]string, len(l.all))
	l.prints = make([]copyGroupsPrint, len(l.all))
	l.changed = make([]bool, len(l.all))
	l.needsFiles = make([]bool, len(l.all))
	l.index = make(map[string]int, len(l.all))
	l.held = &batchFiles{
		svc:         s,
		byKey:       make(map[string]*batchFileData),
		fetched:     make(map[string]qbt.TorrentFiles),
		fetchedOnly: true,
	}
	m := s.matcher()
	for _, inst := range l.instances {
		prefix := strconv.Itoa(inst.id) + "|"
		for i := inst.lo; i < inst.hi; i++ {
			t := l.all[i].Torrent
			key := ""
			if t.Hash != "" {
				key = prefix + t.Hash
			}
			l.keys[i] = key
			l.index[key] = i
			l.prints[i] = newCopyGroupsPrint(t)
			changed := last == nil || last.prints[key] != l.prints[i]
			l.changed[i] = changed
			if changed {
				l.changedIdx = append(l.changedIdx, i)
				l.needsFiles[i] = nameNeedsFiles(m.readName(t.Name).release)
			}
		}
	}
	return l
}

func (l *copyGroupSearch) initPlaces() {
	l.places = make(map[candidateKey]int, len(l.all))
	for i := range l.all {
		l.places[candidateKey{instanceID: l.all[i].InstanceID, hash: l.all[i].Hash}] = i
	}
}

func (l *copyGroupSearch) unchangedFileReads() localReads {
	reads := make(localReads)
	if l.last == nil || len(l.last.reads) == 0 {
		return reads
	}
	for i := range l.all {
		if l.changed[i] {
			continue
		}
		key := l.keys[i]
		if entry, ok := l.last.reads[key]; ok {
			reads[key] = entry
		}
	}
	return reads
}

func (l *copyGroupSearch) changedPathGroups() [][][]int {
	pathGroups := make([][][]int, len(l.instances))
	for n, instance := range l.instances {
		pathGroups[n] = slices.DeleteFunc(sharedPathGroups(l.all[instance.lo:instance.hi]), func(group []int) bool {
			return !slices.ContainsFunc(group, func(i int) bool { return l.changed[instance.lo+i] })
		})
	}
	return pathGroups
}

func (l *copyGroupSearch) readSliceNamesAndPathGroups(ctx context.Context, sliceIdx []int, pathGroups [][][]int) error {
	want := make([]bool, len(l.all))
	for _, i := range sliceIdx {
		if l.needsFiles[i] {
			want[i] = true
		}
	}
	for n, instance := range l.instances {
		for _, group := range pathGroups[n] {
			for _, i := range group {
				want[instance.lo+i] = true
			}
		}
	}
	return l.fetch(ctx, want)
}

func (l *copyGroupSearch) recordSliceFileReads(sliceIdx []int, rules []models.CategoryMappingRule, reads localReads) {
	for _, i := range sliceIdx {
		if !l.needsFiles[i] {
			continue
		}
		key := l.keys[i]
		list := l.held.fetched[key]
		if len(list) == 0 {
			continue
		}
		t := l.all[i].Torrent
		reads[key] = localReadEntry{name: t.Name, category: t.Category, read: l.svc.readLocalFiles(rules, t.Name, t.Category, list), fromFiles: true}
	}
}

func (l *copyGroupSearch) addSliceSharedPathPicks(ctx context.Context, pathGroups [][][]int, picks [][]*candidatePick) {
	for n, instance := range l.instances {
		if len(pathGroups[n]) == 0 {
			continue
		}
		shared := make([][]*candidatePick, instance.hi-instance.lo)
		l.held.addSharedPathPicks(ctx, instance.id, l.all[instance.lo:instance.hi], l.readable(instance, pathGroups[n]), shared, CrossMatchNeeds{})
		for k := range shared {
			picks[instance.lo+k] = append(picks[instance.lo+k], shared[k]...)
		}
	}
}

func (l *copyGroupSearch) readPicks(ctx context.Context, picks [][]*candidatePick, active []bool) error {
	want := make([]bool, len(l.all))
	for i := range picks {
		if len(picks[i]) == 0 {
			continue
		}
		picks[i] = slices.DeleteFunc(picks[i], func(p *candidatePick) bool {
			c := l.places[p.entry.key()]
			return c == i || !active[i] && !active[c]
		})
		for _, p := range picks[i] {
			want[i], want[l.places[p.entry.key()]] = true, true
		}
	}
	return l.fetch(ctx, want)
}

func (l *copyGroupSearch) links(roots []int, pairs, shared [][2]string, newSizes map[string][]int64, reads localReads) *CopyLinks {
	next := &CopyLinks{prints: make(map[string]copyGroupsPrint, len(l.all)), pairs: pairs, shared: shared, sizes: map[string][]int64{}, reads: reads}
	for i := range l.all {
		if !l.failed[i] {
			next.prints[l.keys[i]] = l.prints[i]
		}
	}
	for _, pair := range slices.Concat(pairs, shared) {
		for _, key := range pair {
			if _, ok := next.sizes[key]; !ok {
				if sizes, ok := newSizes[key]; ok {
					next.sizes[key] = sizes
				} else if l.last != nil {
					next.sizes[key] = l.last.sizes[key]
				}
			}
		}
	}
	next.parts = sharedParts(l.all, l.keys, roots, l.index, shared, next.sizes)
	return next
}

func wantedSizesOf(list qbt.TorrentFiles) []int64 {
	sizes := make([]int64, 0, len(list))
	for _, f := range list {
		if f.Priority != 0 {
			sizes = append(sizes, f.Size)
		}
	}
	return sizes
}

func (l *copyGroupSearch) readable(instance copyGroupInstance, pathGroups [][]int) [][]int {
	for g, group := range pathGroups {
		pathGroups[g] = slices.DeleteFunc(group, func(i int) bool {
			return len(l.held.fetched[l.keys[instance.lo+i]]) == 0
		})
	}
	return pathGroups
}

func (l *copyGroupSearch) fetch(ctx context.Context, want []bool) error {
	for _, instance := range l.instances {
		var torrents []qbittorrent.CrossInstanceTorrentView
		var indices []int
		for i := instance.lo; i < instance.hi; i++ {
			if want[i] && !l.asked[i] {
				l.asked[i] = true
				torrents = append(torrents, l.all[i])
				indices = append(indices, i)
			}
		}
		if len(torrents) == 0 {
			continue
		}
		files, err := l.read(ctx, instance.id, torrents)
		if err != nil {
			return err
		}
		for n, idx := range indices {
			l.held.fetched[l.keys[idx]] = files[torrents[n].Hash]
		}
	}
	return nil
}

func (l *copyGroupSearch) appendSliceLinks(
	ctx context.Context,
	picks [][]*candidatePick,
	pairs, shared *[][2]string,
	newSizes map[string][]int64,
) error {
	captureSizes := func(key string, files qbt.TorrentFiles) {
		if _, ok := newSizes[key]; !ok {
			newSizes[key] = wantedSizesOf(files)
		}
	}
	for i := range l.all {
		if err := ctx.Err(); err != nil {
			return err
		}
		if len(picks[i]) == 0 {
			continue
		}
		source := l.all[i]
		sourceKey := l.keys[i]
		var sourcePath string
		if slices.ContainsFunc(picks[i], func(p *candidatePick) bool { return p.entry.instanceID == source.InstanceID && p.nameOrRelease == "" }) {
			sourcePath = source.SavePath
		}
		sourceData, ok := l.held.getByKey(ctx, sourceKey, source.InstanceID, source.Hash, sourcePath)
		if !ok {
			continue
		}
		captureSizes(sourceKey, sourceData.files)
		for _, p := range picks[i] {
			c := l.places[p.entry.key()]
			candidateKey := l.keys[c]
			sameInstance := p.entry.instanceID == source.InstanceID
			var candidatePath string
			if sameInstance && p.nameOrRelease == "" {
				candidatePath = p.entry.savePath
			}
			candidateData, ok := l.held.getByKey(ctx, candidateKey, p.entry.instanceID, p.entry.hash, candidatePath)
			if !ok {
				continue
			}
			captureSizes(candidateKey, candidateData.files)
			pair := [2]string{sourceKey, candidateKey}
			switch {
			case slices.Equal(sourceData.data.sizes, candidateData.data.sizes) &&
				localMatchTier(sameInstance, p.nameOrRelease, sourceData.data, candidateData.data, nil) != "":
				*pairs = append(*pairs, pair)
			case sharesFiles(sourceData, candidateData):
				*shared = append(*shared, pair)
			}
		}
	}
	return nil
}

func (l *copyGroupSearch) finishLinks(newPairs, newShared [][2]string) ([]int, [][2]string, [][2]string) {
	parent := make([]int, len(l.all))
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
	var pairs, shared [][2]string
	if l.last != nil {
		pairs = l.kept(l.last.pairs)
		shared = l.kept(l.last.shared)
	}
	unread := func(pair [2]string) bool { return l.failed[l.index[pair[0]]] || l.failed[l.index[pair[1]]] }
	pairs = append(pairs, slices.DeleteFunc(newPairs, unread)...)
	shared = append(shared, slices.DeleteFunc(newShared, unread)...)
	for _, pair := range pairs {
		parent[root(l.index[pair[1]])] = root(l.index[pair[0]])
	}
	for i := range parent {
		parent[i] = root(i)
	}
	return parent, pairs, shared
}

func (l *copyGroupSearch) kept(last [][2]string) [][2]string {
	var kept [][2]string
	for _, pair := range last {
		a, okA := l.index[pair[0]]
		b, okB := l.index[pair[1]]
		if okA && okB && !l.changed[a] && !l.changed[b] && !l.failed[a] && !l.failed[b] {
			kept = append(kept, pair)
		}
	}
	return kept
}

func sharesFiles(a, b *batchFileData) bool {
	if len(a.files) == 0 || len(b.files) == 0 {
		return false
	}
	sizes := a.wantedSizeSet()
	if len(sizes) == 0 {
		return false
	}
	return slices.ContainsFunc(b.files, func(f qbt.TorrentFile) bool {
		if f.Priority == 0 {
			return false
		}
		_, ok := sizes[f.Size]
		return ok
	})
}

func copyGroupsOf(all []qbittorrent.CrossInstanceTorrentView, roots []int, key []byte) []CopyGroup {
	members := make(map[int][]int)
	for i, r := range roots {
		members[r] = append(members[r], i)
	}
	var groups []CopyGroup
	for i := range all {
		group := members[i]
		if len(group) < 2 {
			continue
		}
		rep := all[slices.MinFunc(group, func(a, b int) int {
			return qbittorrent.CompareRepresentative(all[a].InstanceID, all[a].Torrent, all[b].InstanceID, all[b].Torrent)
		})]
		copyGroup := CopyGroup{ID: copyGroupID(key, rep.InstanceID, rep.Hash)}
		for _, member := range group {
			copyGroup.Members = append(copyGroup.Members, qbittorrent.CopyGroupMember{InstanceID: all[member].InstanceID, Hash: all[member].Hash})
		}
		groups = append(groups, copyGroup)
	}
	return groups
}

func copyGroupID(key []byte, instanceID int, hash string) uint64 {
	mac := hmac.New(sha256.New, key)
	if hash != "" {
		var buf [32]byte
		prefix := append(strconv.AppendInt(buf[:0], int64(instanceID), 10), '|')
		mac.Write(prefix)
		mac.Write([]byte(hash))
	}
	return binary.BigEndian.Uint64(mac.Sum(nil))
}

func sharedParts(all []qbittorrent.CrossInstanceTorrentView, keys []string, roots []int, index map[string]int, shared [][2]string, sizes map[string][]int64) map[int]map[string][]qbittorrent.SharedPart {
	if len(shared) == 0 {
		return nil
	}
	parent := slices.Clone(roots)
	root := func(i int) int {
		for parent[i] != i {
			parent[i] = parent[parent[i]]
			i = parent[i]
		}
		return i
	}
	for _, pair := range shared {
		parent[root(index[pair[1]])] = root(index[pair[0]])
	}
	split := make(map[int]bool, len(shared))
	for _, pair := range shared {
		split[root(index[pair[0]])] = true
	}
	type setOnInstance struct{ root, instanceID int }
	members := map[setOnInstance][]int{}
	var order []setOnInstance
	for i := range all {
		key := setOnInstance{root(i), all[i].InstanceID}
		if !split[key.root] {
			continue
		}
		if _, ok := members[key]; !ok {
			order = append(order, key)
		}
		members[key] = append(members[key], i)
	}

	parts := map[int]map[string][]qbittorrent.SharedPart{}
	var nextID uint64
	for _, key := range order {
		set := members[key]
		if len(set) < 2 {
			continue
		}
		lists := make([][]int64, len(set))
		for n, i := range set {
			lists[n] = sizes[keys[i]]
		}
		held, partSizes := splitIntoParts(lists)
		if parts[key.instanceID] == nil {
			parts[key.instanceID] = map[string][]qbittorrent.SharedPart{}
		}
		for n, i := range set {
			list := make([]qbittorrent.SharedPart, len(held[n]))
			for k, part := range held[n] {
				list[k] = qbittorrent.SharedPart{ID: nextID + uint64(part), Size: partSizes[part]}
			}
			parts[key.instanceID][all[i].Hash] = list
		}
		nextID += uint64(len(partSizes))
	}
	return parts
}

func splitIntoParts(lists [][]int64) ([][]int, []int64) {
	counts := make([]map[int64]int, len(lists))
	var sizes []int64
	for n, list := range lists {
		counts[n] = make(map[int64]int, len(list))
		for _, size := range list {
			counts[n][size]++
		}
		sizes = append(sizes, list...)
	}
	slices.Sort(sizes)
	split := partSplit{held: make([][]int, len(lists)), partOf: map[string]int{}}
	holders := make([]byte, len(lists))
	for _, size := range slices.Compact(sizes) {
		most := 0
		for n := range lists {
			most = max(most, counts[n][size])
		}
		for k := range most {
			for n := range lists {
				holders[n] = '0'
				if counts[n][size] > k {
					holders[n] = '1'
				}
			}
			split.add(holders, size)
		}
	}
	return split.held, split.sizes
}

type partSplit struct {
	held   [][]int
	sizes  []int64
	partOf map[string]int
}

func (p *partSplit) add(holders []byte, size int64) {
	part, ok := p.partOf[string(holders)]
	if !ok {
		part = len(p.sizes)
		p.partOf[string(holders)] = part
		p.sizes = append(p.sizes, 0)
		for n, holder := range holders {
			if holder == '1' {
				p.held[n] = append(p.held[n], part)
			}
		}
	}
	p.sizes[part] += size
}
