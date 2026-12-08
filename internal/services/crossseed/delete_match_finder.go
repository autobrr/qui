// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"maps"
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type DeleteMatchFinder struct {
	svc  *Service
	kept map[int]*keptIndex
}

func (s *Service) KeepDeleteMatchIndex() *DeleteMatchFinder {
	return &DeleteMatchFinder{svc: s, kept: make(map[int]*keptIndex)}
}

func (f *DeleteMatchFinder) FindDeleteMatches(ctx context.Context, selection map[int][]string) (*DeleteMatchesResponse, error) {
	return f.svc.findDeleteMatches(ctx, f, selection)
}

type keptIndex struct {
	ix        *sourceIndex
	instances []instanceKey
	sources   map[string]int
	others    map[candidateKey]int
	reads     map[localReadKey]localReadEntry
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

func sameIndexed(a, b *qbt.Torrent) bool {
	return a.Name == b.Name && a.Category == b.Category && a.Size == b.Size && a.TotalSize == b.TotalSize &&
		a.SavePath == b.SavePath && a.ContentPath == b.ContentPath && a.InfohashV1 == b.InfohashV1 && a.InfohashV2 == b.InfohashV2
}

func (f *DeleteMatchFinder) index(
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
			call.others = liveViews(call.others, gone, instanceID)
			return &call, gone
		}
	}
	delete(f.kept, instanceID)
	ix := f.svc.indexSource(ctx, instanceID, true, slices.Clone(torrents), instances)
	if ctx.Err() == nil {
		f.kept[instanceID] = keep(ix, instances)
	}
	return ix, nil
}

func keep(ix *sourceIndex, instances []*models.Instance) *keptIndex {
	k := &keptIndex{ix: ix, instances: instanceKeys(instances), sources: make(map[string]int, len(ix.torrents)),
		others: make(map[candidateKey]int, len(ix.others)), reads: make(map[localReadKey]localReadEntry), groupsAt: groupsAtOf(len(ix.torrents), ix.pathGroups)}
	for i := range ix.torrents {
		k.sources[ix.torrents[i].Hash] = i
		k.keepRead(ix.instanceID, ix.torrents[i].Torrent)
	}
	for i := range ix.others {
		k.others[candidateKey{instanceID: ix.others[i].InstanceID, hash: ix.others[i].Hash}] = i
		k.keepRead(ix.others[i].InstanceID, ix.others[i].Torrent)
	}
	return k
}

func (k *keptIndex) keepRead(instanceID int, torrent *qbt.Torrent) {
	if entry, ok := k.ix.reads.entry(instanceID, torrent); ok {
		k.reads[localReadKey{instanceID: instanceID, hash: torrent.Hash}] = entry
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
	next := 0
	for i := range torrents {
		hash := torrents[i].Hash
		at := next
		if at >= len(ix.torrents) || ix.torrents[at].Hash != hash {
			var ok bool
			if at, ok = k.sources[hash]; !ok {
				return nil, false
			}
		}
		if kept := ix.torrents[at].Torrent; kept != torrents[i].Torrent && !sameIndexed(kept, torrents[i].Torrent) {
			return nil, false
		}
		seen[at], from[i], next = true, at, at+1
	}
	otherSeen := make([]bool, len(ix.others))
	var added []qbittorrent.CrossInstanceTorrentView
	if ix.sourceTrusted {
		var ok bool
		if added, ok = k.otherLists(ctx, s, instances, otherSeen); !ok {
			return nil, false
		}
	}
	gone := make(map[candidateKey]struct{})
	k.goneNow = k.goneNow[:0]
	for i, ok := range seen {
		if !ok {
			gone[candidateKey{instanceID: ix.instanceID, hash: ix.torrents[i].Hash}] = struct{}{}
			k.goneNow = append(k.goneNow, i)
		}
	}
	for i, ok := range otherSeen {
		if !ok {
			gone[candidateKey{instanceID: ix.others[i].InstanceID, hash: ix.others[i].Hash}] = struct{}{}
		}
	}
	if !k.sameReads(s, gone) {
		return nil, false
	}
	for i, at := range from {
		ix.torrents[at] = torrents[i]
	}
	k.add(ctx, s, added)
	return gone, true
}

func (k *keptIndex) otherLists(ctx context.Context, s *Service, instances []*models.Instance, seen []bool) ([]qbittorrent.CrossInstanceTorrentView, bool) {
	ix := k.ix
	var added []qbittorrent.CrossInstanceTorrentView
	for _, inst := range instances {
		if inst.ID == ix.instanceID || !inst.IsActive || !models.FilesystemCapabilitiesOf(inst).Has(models.CapabilityTrustedIdentity) {
			continue
		}
		views, err := s.syncManager.GetCachedInstanceTorrents(ctx, inst.ID)
		offline := slices.ContainsFunc(ix.unchecked, func(u UncheckedInstance) bool {
			return u.InstanceID == inst.ID && u.Reason == UncheckedOffline
		})
		if (err != nil) != offline {
			return nil, false
		}
		for i := range views {
			at, ok := k.others[candidateKey{instanceID: inst.ID, hash: views[i].Hash}]
			switch {
			case !ok:
				added = append(added, views[i])
			case !sameIndexed(ix.others[at].Torrent, views[i].Torrent):
				return nil, false
			default:
				seen[at] = true
			}
		}
	}
	return added, true
}

func (k *keptIndex) sameReads(s *Service, gone map[candidateKey]struct{}) bool {
	ix := k.ix
	held := func(key localReadKey) *qbt.Torrent {
		if _, left := gone[candidateKey(key)]; left {
			return nil
		}
		if key.instanceID == ix.instanceID {
			if at, ok := k.sources[key.hash]; ok {
				return ix.torrents[at].Torrent
			}
			return nil
		}
		if at, ok := k.others[candidateKey(key)]; ok {
			return ix.others[at].Torrent
		}
		return nil
	}
	return s.localReadMemo.gives(k.reads, held)
}

func (k *keptIndex) add(ctx context.Context, s *Service, added []qbittorrent.CrossInstanceTorrentView) {
	if len(added) == 0 {
		return
	}
	ix := k.ix
	if ix.otherIdx == nil {
		ix.otherIdx = newMatchIndex()
	}
	byInstance := make(map[int][]qbittorrent.CrossInstanceTorrentView)
	for _, view := range added {
		byInstance[view.InstanceID] = append(byInstance[view.InstanceID], view)
	}
	for _, instanceID := range slices.Sorted(maps.Keys(byInstance)) {
		maps.Copy(ix.reads, s.readLocalTorrents(ctx, instanceID, viewTorrents(byInstance[instanceID])))
	}
	for _, view := range added {
		at := len(ix.others)
		ix.others = append(ix.others, view)
		s.indexView(ix.otherIdx, &ix.others[at], false, ix.reads)
		k.others[candidateKey{instanceID: view.InstanceID, hash: view.Hash}] = at
		k.keepRead(view.InstanceID, view.Torrent)
	}
}

func (k *keptIndex) livePathGroups() (groups, groupsAt [][]int) {
	ix, goneAt := k.ix, k.goneNow
	if len(goneAt) == 0 {
		return ix.pathGroups, k.groupsAt
	}
	if slices.Equal(goneAt, k.goneAt) {
		return k.live, k.liveAt
	}
	stay := make([]int, 0, len(ix.torrents)-len(goneAt))
	views := make([]qbittorrent.CrossInstanceTorrentView, 0, cap(stay))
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

func liveViews(views []qbittorrent.CrossInstanceTorrentView, gone map[candidateKey]struct{}, sourceID int) []qbittorrent.CrossInstanceTorrentView {
	othersLeft := false
	for key := range gone {
		othersLeft = othersLeft || key.instanceID != sourceID
	}
	if !othersLeft {
		return views
	}
	return slices.DeleteFunc(slices.Clone(views), func(v qbittorrent.CrossInstanceTorrentView) bool {
		_, left := gone[candidateKey{instanceID: v.InstanceID, hash: v.Hash}]
		return left
	})
}
