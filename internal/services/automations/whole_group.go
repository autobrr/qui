// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"cmp"
	"iter"
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"
)

const logMsgRemoveWholeGroup = "automations: removing torrent with files (the run removes every torrent that shares them)"

type wholeGroup struct {
	members []string
	last    string
	kept    bool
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
	var position map[string]int
	for _, hash := range d.order {
		entry := d.byHash[hash]
		if entry.group != nil || !runRemovesWholeGroup(evalCtx, entry.sharers, sharesOnly) {
			continue
		}
		if position == nil {
			position = make(map[string]int, len(d.order))
			for i, selected := range d.order {
				position[selected] = i
			}
		}
		group := &wholeGroup{members: slices.Clone(entry.sharers)}
		slices.SortFunc(group.members, func(a, b string) int { return cmp.Compare(position[a], position[b]) })
		group.last = largestTorrent(group.members, evalCtx.CrossSeedFilesByHash)
		for _, member := range group.members {
			selected := d.byHash[member]
			selected.group = group
			selected.logMsg = logMsgRemoveWholeGroup
			d.byHash[member] = selected
		}
	}
}

func largestTorrent(hashes []string, filesByHash map[string]qbt.TorrentFiles) string {
	largest, most := "", int64(-1)
	for _, hash := range hashes {
		var bytes int64
		for _, file := range filesByHash[hash] {
			bytes += file.Size
		}
		if bytes > most {
			largest, most = hash, bytes
		}
	}
	return largest
}

func (d *deletionSelection) deletePasses(left map[string]struct{}) iter.Seq[ruleDeletes] {
	return func(yield func(ruleDeletes) bool) {
		for _, deletes := range d.groupDeletes(beforeLastTorrents) {
			if !yield(deletes) {
				return
			}
		}
		for _, deletes := range d.groupDeletes(d.lastTorrents(left)) {
			if !yield(deletes) {
				return
			}
		}
	}
}

func beforeLastTorrents(pending selectedDeletion) (mode string, send bool) {
	return pending.batchMode, !pending.isLastOfGroup()
}

func (d *deletionSelection) lastTorrents(left map[string]struct{}) func(selectedDeletion) (string, bool) {
	return func(pending selectedDeletion) (mode string, send bool) {
		if !pending.isLastOfGroup() {
			return "", false
		}
		for _, member := range pending.group.members {
			if _, gone := left[member]; !gone && member != pending.hash {
				pending.group.kept = true
				log.Warn().Str("hash", pending.hash).Str("stayed", member).Str("ruleName", pending.rule.name).
					Msg("automations: keeping the files of a group, a torrent that shares them stayed")
				return DeleteModeKeepFiles, true
			}
		}
		return DeleteModeWithFiles, true
	}
}

func (d *deletionSelection) settleGroups(left map[string]struct{}) {
	for _, pending := range d.byHash {
		if pending.group == nil {
			continue
		}
		if _, gone := left[pending.group.last]; !gone {
			pending.group.kept = true
		}
	}
}

func (d selectedDeletion) isLastOfGroup() bool {
	return d.group != nil && d.group.last == d.hash
}

func (d selectedDeletion) waitsForLastOfGroup() bool {
	return d.group != nil && d.group.last != d.hash
}

func (d *deletionSelection) removedWith(hash string) []selectedDeletion {
	pending, ok := d.byHash[hash]
	if !ok {
		return nil
	}
	if !pending.isLastOfGroup() {
		return []selectedDeletion{pending}
	}
	removed := make([]selectedDeletion, 0, len(pending.group.members))
	for _, member := range pending.group.members {
		if selected, ok := d.byHash[member]; ok {
			removed = append(removed, selected)
		}
	}
	return removed
}
