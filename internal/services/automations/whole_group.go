// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"iter"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
)

const (
	logMsgRemoveWholeGroup = "automations: removing torrent with files (the run removes every torrent that shares them)"
	maxStayedHashesLogged  = 20
)

type preserveClaim struct {
	torrent *qbt.Torrent
	order   int
	counted bool
}

type wholeGroup struct {
	countedBy *ruleRef
	missing   bool
	members   []string
	last      string
	kept      bool
}

func preserveSharers(torrent qbt.Torrent, crossSeeds *crossSeedGroups, filesByHash map[string]qbt.TorrentFiles) (sharers []string, keep bool) {
	verified, ok := crossSeedGroupMembers(torrent, crossSeeds.members(torrent.Hash), nil, cachedTorrentFilesFetcher(filesByHash))
	if !ok {
		return nil, true
	}
	if len(verified) == 1 {
		return nil, false
	}
	return verified, true
}

func runRemovesWholeGroup(evalCtx *EvalContext, sharers []string, removed func(hash string) bool) bool {
	for _, hash := range sharers {
		if !removed(hash) {
			return false
		}
		if _, keep := otherInstanceKeepsFiles(evalCtx, hash); keep {
			return false
		}
	}
	return len(sharers) > 0
}

func (d *deletionSelection) markWholeGroups(evalCtx *EvalContext) {
	sharesOnly := func(hash string) bool { return len(d.byHash[hash].sharers) > 0 }
	skipped := 0
	for _, hash := range d.order {
		entry := d.byHash[hash]
		if entry.group != nil || !runRemovesWholeGroup(evalCtx, entry.sharers, sharesOnly) {
			continue
		}
		group := &wholeGroup{members: entry.sharers}
		group.last = evalCtx.lastTorrent(group.members)
		if group.last == "" {
			skipped++
			for _, member := range group.members {
				delete(d.byHash, member)
			}
			continue
		}
		for _, member := range group.members {
			selected := d.byHash[member]
			if evalCtx.preserveClaims[member].counted {
				group.countedBy = new(selected.rule)
			}
			selected.group = group
			selected.logMsg = logMsgRemoveWholeGroup
			d.byHash[member] = selected
		}
	}
	if skipped > 0 {
		d.order = slices.DeleteFunc(d.order, func(hash string) bool { _, ok := d.byHash[hash]; return !ok })
		log.Warn().Int("groups", skipped).Msg("automations: skipped preserve deletes because no single torrent covers all shared files")
	}
}

func (e *EvalContext) lastTorrent(hashes []string) string {
	var shared int
	owners := make(map[string]int)
	if len(hashes) > 2 {
		for _, hash := range hashes {
			for _, file := range e.CrossSeedFilesByHash[hash] {
				key := resolvedTorrentFilePath(*e.preserveClaims[hash].torrent, file.Name)
				owners[key]++
				if owners[key] == 2 {
					shared++
				}
			}
		}
	}
	last := ""
	var most int64
	for _, hash := range hashes {
		claim := e.preserveClaims[hash]
		var bytes int64
		covered := 0
		for _, file := range e.CrossSeedFilesByHash[hash] {
			if file.Priority != 0 {
				bytes += file.Size
			}
			if shared > 0 && owners[resolvedTorrentFilePath(*claim.torrent, file.Name)] > 1 {
				covered++
			}
		}
		if covered == shared && (last == "" || bytes > most || bytes == most && claim.order < e.preserveClaims[last].order) {
			last, most = hash, bytes
		}
	}
	return last
}

func (d *deletionSelection) deletePasses(left map[string]struct{}, stillShared func(selectedDeletion) bool) iter.Seq[ruleDeletes] {
	return func(yield func(ruleDeletes) bool) {
		for _, deletes := range d.groupDeletes(beforeLastTorrents) {
			if !yield(deletes) {
				return
			}
		}
		for _, deletes := range d.groupDeletes(d.lastTorrents(left, stillShared)) {
			if !yield(deletes) {
				return
			}
		}
	}
}

func beforeLastTorrents(pending selectedDeletion) (mode string, send bool) {
	return pending.batchMode, !pending.isLastOfGroup()
}

func (d *deletionSelection) lastTorrents(left map[string]struct{}, stillShared func(selectedDeletion) bool) func(selectedDeletion) (string, bool) {
	return func(pending selectedDeletion) (mode string, send bool) {
		if !pending.isLastOfGroup() {
			return "", false
		}
		for _, member := range pending.group.members {
			if _, gone := left[member]; !gone && member != pending.hash {
				pending.group.kept = true
				return DeleteModeKeepFiles, true
			}
		}
		if stillShared(pending) {
			pending.group.kept = true
			return DeleteModeKeepFiles, !pending.group.missing
		}
		return DeleteModeWithFiles, true
	}
}

type secondRead struct {
	keepAll bool
	present map[string]struct{}
	moved   map[string]struct{}
	arrived []string
}

func (s *Service) stillSharedInInstance(ctx context.Context, instanceID int, deletions *deletionSelection, atRunStart map[string]*qbt.Torrent) func(selectedDeletion) bool {
	var again *secondRead
	return func(last selectedDeletion) bool {
		if again == nil {
			again = s.readInstanceAgain(ctx, instanceID, deletions, atRunStart)
		}
		return again.keepsFilesOf(last, atRunStart)
	}
}

func (s *Service) readInstanceAgain(ctx context.Context, instanceID int, deletions *deletionSelection, atRunStart map[string]*qbt.Torrent) *secondRead {
	current, err := s.syncManager.GetTorrentRefsFresh(ctx, instanceID, qbittorrent.TorrentRefFilter{WithHelperTorrents: true})
	if err != nil {
		log.Warn().Err(err).Int("instanceID", instanceID).Msg("automations: could not read the instance again, keeping the files of the groups that the run removes whole")
		return &secondRead{keepAll: true}
	}
	again := &secondRead{present: make(map[string]struct{}), moved: make(map[string]struct{})}
	for _, torrent := range current {
		if torrent.State == qbt.TorrentStateMoving {
			again.keepAll = true
		}
		if deletions.byHash[torrent.Hash].group != nil {
			again.present[torrent.Hash] = struct{}{}
		}
		start, known := atRunStart[torrent.Hash]
		switch {
		case !known:
			again.arrived = append(again.arrived, sharedPathKey(torrent))
		case start.ContentPath != torrent.ContentPath || start.SavePath != torrent.SavePath || start.AddedOn != torrent.AddedOn:
			again.moved[torrent.Hash] = struct{}{}
			again.arrived = append(again.arrived, sharedPathKey(torrent), movedPathKey(start, torrent))
		}
	}
	if again.keepAll {
		log.Info().Int("instanceID", instanceID).Msg("automations: qBittorrent is moving a torrent, keeping the files of the groups that the run removes whole")
	}
	return again
}

func (r *secondRead) keepsFilesOf(last selectedDeletion, atRunStart map[string]*qbt.Torrent) bool {
	if r.present != nil {
		if _, ok := r.present[last.hash]; !ok {
			last.group.missing = true
			return true
		}
	}
	if r.keepAll {
		return true
	}
	if _, lastMoved := r.moved[last.hash]; lastMoved {
		return true
	}
	for _, member := range last.group.members {
		if _, stays := r.present[member]; stays && member != last.hash {
			return true
		}
	}
	path := sharedPathKey(atRunStart[last.hash])
	return slices.ContainsFunc(r.arrived, func(other string) bool { return pathsNest(path, other) })
}

func sharedPathKey(torrent *qbt.Torrent) string {
	if torrent == nil {
		return ""
	}
	path := torrent.ContentPath
	if path == "" {
		path = torrent.SavePath
	}
	return pathKey(path)
}

func movedPathKey(start, current *qbt.Torrent) string {
	from := pathKey(start.SavePath)
	to := pathKey(current.SavePath)
	content := pathKey(start.ContentPath)
	if !strings.HasPrefix(content, from+"/") {
		return to
	}
	return to + content[len(from):]
}

func pathKey(path string) string {
	return strings.TrimSuffix(normalizePath(path), "/")
}

func pathsNest(a, b string) bool {
	if a == "" || b == "" {
		return true
	}
	return a == b || strings.HasPrefix(a, b+"/") || strings.HasPrefix(b, a+"/")
}

func (d *deletionSelection) settleGroups(instanceID int, left map[string]struct{}) {
	var stayed []string
	settled := make(map[*wholeGroup]struct{})
	keptGroups := 0
	for _, hash := range d.order {
		group := d.byHash[hash].group
		if group == nil {
			continue
		}
		if _, done := settled[group]; done {
			continue
		}
		settled[group] = struct{}{}
		before := len(stayed)
		for _, member := range group.members {
			if _, gone := left[member]; !gone && (!group.missing || member != group.last) {
				stayed = append(stayed, member)
			}
		}
		if len(stayed) > before {
			group.kept = true
			keptGroups++
		}
	}
	if keptGroups > 0 {
		log.Warn().Int("instanceID", instanceID).Int("groups", keptGroups).Int("stayedCount", len(stayed)).
			Strs("stayed", stayed[:min(len(stayed), maxStayedHashesLogged)]).
			Msg("automations: kept the files of groups that the run did not remove whole, a torrent that shares them stayed")
	}
}

func (d selectedDeletion) isLastOfGroup() bool {
	return d.group != nil && d.group.last == d.hash
}

func (d selectedDeletion) waitsForLastOfGroup() bool {
	return d.group != nil && d.group.last != d.hash
}

func (d selectedDeletion) cooldownRule() *ruleRef {
	if d.group != nil {
		return d.group.countedBy
	}
	return &d.rule
}
