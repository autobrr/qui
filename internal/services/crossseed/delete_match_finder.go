// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"maps"
	"reflect"
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type SourceMatchFinder struct {
	svc  *Service
	kept map[int]*keptIndex
}

func (s *Service) KeepSourceMatchIndex() *SourceMatchFinder {
	return &SourceMatchFinder{svc: s, kept: make(map[int]*keptIndex)}
}

func (f *SourceMatchFinder) FindSourceMatches(ctx context.Context, instanceID int, hashes []string) (*DeleteMatchesResponse, error) {
	return f.svc.findDeleteMatches(ctx, f, map[int][]string{instanceID: hashes}, sharedFilesOnSource)
}

type keptIndex struct {
	ix        *sourceIndex
	instances []instanceKey
	sources   map[string]int
	reads     map[localReadKey]localReadEntry
	needed    []localReadKey
	groupsAt  [][]int
	goneNow   []int
	goneAt    []int
	live      [][]int
	liveAt    [][]int
}

func groupsAtOf(n int, groups [][]int) [][]int {
	at := make([][]int, n)
	for g, group := range groups {
		for _, i := range group {
			at[i] = append(at[i], g)
		}
	}
	return at
}

type instanceKey struct {
	id      int
	name    string
	active  bool
	trusted bool
}

func instanceKeys(instances []*models.Instance) []instanceKey {
	keys := make([]instanceKey, len(instances))
	for i, inst := range instances {
		keys[i] = instanceKey{id: inst.ID, name: inst.Name, active: inst.IsActive,
			trusted: models.FilesystemCapabilitiesOf(inst).Has(models.CapabilityTrustedIdentity)}
	}
	return keys
}

type indexedFields struct {
	name, category, savePath, contentPath, v1, v2 string
	size, totalSize                               int64
}

func indexedOf(t *qbt.Torrent) indexedFields {
	return indexedFields{name: t.Name, category: t.Category, savePath: t.SavePath, contentPath: t.ContentPath,
		v1: t.InfohashV1, v2: t.InfohashV2, size: t.Size, totalSize: t.TotalSize}
}

func sameIndexed(a, b *qbt.Torrent) bool {
	return a == b || indexedOf(a) == indexedOf(b)
}

func (f *SourceMatchFinder) index(
	ctx context.Context,
	instanceID int,
	torrents []qbittorrent.CrossInstanceTorrentView,
	instances []*models.Instance,
) (*sourceIndex, map[candidateKey]struct{}) {
	if k := f.kept[instanceID]; k != nil {
		if gone, ok := k.refresh(ctx, f.svc, torrents, instances); ok {
			call := *k.ix
			call.pos = k.sources
			call.pathGroups, call.groupsAt = k.livePathGroups()
			return &call, gone
		}
	}
	delete(f.kept, instanceID)
	ix := f.svc.indexSource(ctx, instanceID, sharedFilesOnSource, slices.Clone(torrents), instances)
	f.kept[instanceID] = keep(f.svc.matcher(), ix, instances)
	return ix, nil
}

func keep(m matcher, ix *sourceIndex, instances []*models.Instance) *keptIndex {
	k := &keptIndex{ix: ix, instances: instanceKeys(instances), sources: make(map[string]int, len(ix.torrents)),
		reads: make(map[localReadKey]localReadEntry), groupsAt: groupsAtOf(len(ix.torrents), ix.pathGroups)}
	for i := range ix.torrents {
		k.sources[ix.torrents[i].Hash] = i
		k.keepRead(m, ix.instanceID, ix.torrents[i].Torrent)
	}
	return k
}

func (k *keptIndex) keepRead(m matcher, instanceID int, torrent *qbt.Torrent) {
	if torrent.Hash == "" || !nameNeedsFiles(m.readName(torrent.Name).release) {
		return
	}
	key := localReadKey{instanceID: instanceID, hash: torrent.Hash}
	k.needed = append(k.needed, key)
	if entry, ok := k.ix.reads.entry(instanceID, torrent); ok {
		k.reads[key] = entry
	}
}

func (k *keptIndex) refresh(
	ctx context.Context,
	s *Service,
	torrents []qbittorrent.CrossInstanceTorrentView,
	instances []*models.Instance,
) (map[candidateKey]struct{}, bool) {
	ix := k.ix
	if !slices.Equal(k.instances, instanceKeys(instances)) {
		return nil, false
	}
	seen := make([]bool, len(ix.torrents))
	from := make([]int, len(torrents))
	for i := range torrents {
		at, ok := k.sources[torrents[i].Hash]
		if !ok || !sameIndexed(ix.torrents[at].Torrent, torrents[i].Torrent) {
			return nil, false
		}
		seen[at], from[i] = true, at
	}
	gone := make(map[candidateKey]struct{})
	k.goneNow = k.goneNow[:0]
	for i, ok := range seen {
		if !ok {
			gone[candidateKey{instanceID: ix.instanceID, hash: ix.torrents[i].Hash}] = struct{}{}
			k.goneNow = append(k.goneNow, i)
		}
	}
	for i, at := range from {
		ix.torrents[at] = torrents[i]
	}
	if !k.sameReads(ctx, s, gone) {
		return nil, false
	}
	return gone, true
}

func (k *keptIndex) sameReads(ctx context.Context, s *Service, gone map[candidateKey]struct{}) bool {
	ix := k.ix
	byInstance := make(map[int][]*qbt.Torrent)
	for _, key := range k.needed {
		if _, left := gone[candidateKey(key)]; left {
			continue
		}
		byInstance[key.instanceID] = append(byInstance[key.instanceID], ix.torrents[k.sources[key.hash]].Torrent)
	}
	for _, instanceID := range slices.Sorted(maps.Keys(byInstance)) {
		torrents := byInstance[instanceID]
		reads := s.readLocalTorrents(ctx, instanceID, slices.Values(torrents))
		for _, torrent := range torrents {
			got, ok := reads.entry(instanceID, torrent)
			held, had := k.reads[localReadKey{instanceID: instanceID, hash: torrent.Hash}]
			if ok != had || ok && !reflect.DeepEqual(got.read, held.read) {
				return false
			}
		}
	}
	return true
}

func (k *keptIndex) livePathGroups() (groups, groupsAt [][]int) {
	ix, goneAt := k.ix, k.goneNow
	if len(goneAt) == 0 {
		return ix.pathGroups, k.groupsAt
	}
	if slices.Equal(goneAt, k.goneAt) {
		return k.live, k.liveAt
	}
	stay := make([]int, 0, len(ix.torrents))
	views := make([]qbittorrent.CrossInstanceTorrentView, 0, len(ix.torrents))
	for i := range ix.torrents {
		if _, found := slices.BinarySearch(goneAt, i); !found {
			stay = append(stay, i)
			views = append(views, ix.torrents[i])
		}
	}
	groups = sharedPathGroups(views)
	for _, group := range groups {
		for j, at := range group {
			group[j] = stay[at]
		}
	}
	k.goneAt, k.live, k.liveAt = slices.Clone(goneAt), groups, groupsAtOf(len(ix.torrents), groups)
	return k.live, k.liveAt
}
