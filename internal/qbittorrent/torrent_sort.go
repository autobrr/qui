// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/pkg/stringutils"
)

func (sm *SyncManager) sortTorrents(torrents []*qbt.Torrent, column string, desc bool, trackerHealthSupported bool, cachedHealth *TrackerHealthSnapshot) {
	sm.sortTorrentsFor(torrents, column, desc, trackerHealthSupported, cachedHealth, false)
}

func (sm *SyncManager) sortTorrentsFor(torrents []*qbt.Torrent, column string, desc bool, trackerHealthSupported bool, cachedHealth *TrackerHealthSnapshot, hidesHash bool) {
	health := func(i int) TrackerHealth {
		if !trackerHealthSupported {
			return ""
		}
		return cachedHealth.Health(torrents[i].Hash)
	}
	tie := tieFor(torrents, hidesHash, func(a, b int) int { return a - b })
	sortByIndex(torrents, sm.torrentOrder(torrents, health, sortColumnFor(column, hidesHash), desc, hidesHash, tie, false))
}

func (sm *SyncManager) sortPageTorrents(torrents []*qbt.Torrent, column string, desc bool, trackerHealthSupported bool, cachedHealth *TrackerHealthSnapshot, copyGroups, hidesHash bool, limit, start, end int) []*qbt.Torrent {
	if !copyGroups && limit > 0 && end < len(torrents)/2 {
		return sm.topKTorrents(torrents, column, desc, trackerHealthSupported, cachedHealth, hidesHash, start, end)
	}
	if copyGroups || start < end {
		sm.sortTorrentsFor(torrents, column, desc, trackerHealthSupported, cachedHealth, hidesHash)
		return torrents[start:end]
	}
	return nil
}

func (sm *SyncManager) topKTorrents(torrents []*qbt.Torrent, column string, desc bool, trackerHealthSupported bool, cachedHealth *TrackerHealthSnapshot, hidesHash bool, start, end int) []*qbt.Torrent {
	if start >= end {
		return nil
	}
	health := func(i int) TrackerHealth {
		if !trackerHealthSupported {
			return ""
		}
		return cachedHealth.Health(torrents[i].Hash)
	}
	tie := tieFor(torrents, hidesHash, func(a, b int) int { return a - b })
	compare := sm.torrentOrder(torrents, health, sortColumnFor(column, hidesHash), desc, hidesHash, tie, true)
	indices := topKIndices(len(torrents), end, compare)
	out := make([]*qbt.Torrent, end-start)
	for i, idx := range indices[start:end] {
		out[i] = torrents[idx]
	}
	return out
}

func topKIndices(n, k int, compare func(a, b int) int) []int {
	heap := make([]int, k)
	for i := range k {
		heap[i] = i
	}
	for i := k/2 - 1; i >= 0; i-- {
		siftDownMax(heap, i, compare)
	}
	for i := k; i < n; i++ {
		if compare(i, heap[0]) < 0 {
			heap[0] = i
			siftDownMax(heap, 0, compare)
		}
	}
	slices.SortFunc(heap, compare)
	return heap
}

func siftDownMax(heap []int, i int, compare func(a, b int) int) {
	n := len(heap)
	for {
		left := 2*i + 1
		if left >= n {
			return
		}
		largest := left
		if right := left + 1; right < n && compare(heap[right], heap[left]) > 0 {
			largest = right
		}
		if compare(heap[i], heap[largest]) >= 0 {
			return
		}
		heap[i], heap[largest] = heap[largest], heap[i]
		i = largest
	}
}

func (sm *SyncManager) sortCrossInstanceTorrents(torrents []CrossInstanceTorrentView, column string, desc bool) {
	sm.sortCrossInstanceTorrentsFor(torrents, column, desc, false)
}

func (sm *SyncManager) sortCrossInstanceTorrentsFor(torrents []CrossInstanceTorrentView, column string, desc bool, hidesHash bool) {
	rows := make([]*qbt.Torrent, len(torrents))
	for i := range torrents {
		rows[i] = torrents[i].Torrent
	}
	column = sortColumnFor(column, hidesHash)
	var cachedByInstance map[int]*TrackerHealthSnapshot
	health := func(i int) TrackerHealth {
		id := torrents[i].InstanceID
		cached, ok := cachedByInstance[id]
		if !ok {
			if cachedByInstance == nil {
				cachedByInstance = make(map[int]*TrackerHealthSnapshot)
			}
			cached = sm.GetTrackerHealthSnapshot(id)
			cachedByInstance[id] = cached
		}
		return cached.Health(rows[i].Hash)
	}
	compareInstance := func(a, b int) int {
		return cmp.Or(
			stringutils.CompareFold(torrents[a].InstanceName, torrents[b].InstanceName),
			cmp.Compare(torrents[a].InstanceID, torrents[b].InstanceID),
		)
	}
	tie := tieFor(rows, hidesHash, func(a, b int) int { return cmp.Or(compareInstance(a, b), a-b) })

	if column != "instance" {
		sortByIndex(torrents, sm.torrentOrder(rows, health, column, desc, hidesHash, tie, false))
		return
	}
	byName := sm.torrentOrder(rows, health, "name", false, hidesHash, tie, false)
	sortByIndex(torrents, func(a, b int) int {
		return cmp.Or(flipIf(desc, compareInstance(a, b)), byName(a, b))
	})
}

func (sm *SyncManager) torrentOrder(rows []*qbt.Torrent, health func(int) TrackerHealth, column string, desc, hidesHash bool, tie func(a, b int) int, partial bool) func(a, b int) int {
	switch column {
	case "name":
		return nameOrder(rows, desc, hidesHash, tie, partial)
	case "state":
		return stateOrder(rows, health, desc, hidesHash, tie, partial)
	case "tracker":
		return sm.trackerOrder(rows, desc, hidesHash, tie, partial)
	case "priority":
		return func(a, b int) int {
			pa, pb := rows[a].Priority, rows[b].Priority
			switch {
			case pa == 0 && pb == 0:
			case pa == 0:
				return 1
			case pb == 0:
				return -1
			case pa != pb:
				return flipIf(desc, cmp.Compare(pb, pa))
			}
			return compareHashThenTie(rows, a, b, hidesHash, tie)
		}
	case "eta":
		const infinityETA int64 = 8640000
		return func(a, b int) int {
			ea, eb := rows[a].ETA, rows[b].ETA
			switch {
			case ea == infinityETA && eb == infinityETA:
			case ea == infinityETA:
				return 1
			case eb == infinityETA:
				return -1
			case ea != eb:
				return flipIf(desc, cmp.Compare(ea, eb))
			}
			return compareHashThenTie(rows, a, b, hidesHash, tie)
		}
	case "last_activity":
		return timestampOrder(rows, desc, hidesHash, tie, partial, func(t *qbt.Torrent) int64 { return t.LastActivity / 60 })
	case "added_on":
		return timestampOrder(rows, desc, hidesHash, tie, partial, func(t *qbt.Torrent) int64 { return t.AddedOn })
	case "completion_on":
		return timestampOrder(rows, desc, hidesHash, tie, partial, func(t *qbt.Torrent) int64 { return NormalizeCompletionTimestamp(t.CompletionOn) })
	case "seen_complete":
		return timestampOrder(rows, desc, hidesHash, tie, partial, func(t *qbt.Torrent) int64 { return NormalizeCompletionTimestamp(t.SeenComplete) })
	}

	return torrentFieldOrder(rows, column, desc, hidesHash, tie, partial)
}

func nameOrder(rows []*qbt.Torrent, desc, hidesHash bool, tie func(a, b int) int, partial bool) func(a, b int) int {
	if partial {
		return func(a, b int) int {
			result := stringutils.CompareFold(rows[a].Name, rows[b].Name)
			if result == 0 {
				result = strings.Compare(rows[a].Name, rows[b].Name)
			}
			if result == 0 && !hidesHash {
				result = strings.Compare(rows[a].Hash, rows[b].Hash)
			}
			if result == 0 {
				return tie(a, b)
			}
			return flipIf(desc, result)
		}
	}

	totalLen := 0
	for _, t := range rows {
		totalLen += len(t.Name)
	}
	var buf strings.Builder
	buf.Grow(totalLen)
	offsets := make([]int, len(rows)+1)
	var scratch [256]byte
	for i, t := range rows {
		writeLowerString(&buf, t.Name, &scratch)
		offsets[i+1] = buf.Len()
	}
	joined := buf.String()
	lowered := make([]string, len(rows))
	for i := range rows {
		lowered[i] = joined[offsets[i]:offsets[i+1]]
	}
	return func(a, b int) int {
		result := strings.Compare(lowered[a], lowered[b])
		if result == 0 {
			result = strings.Compare(rows[a].Name, rows[b].Name)
		}
		if result == 0 && !hidesHash {
			result = strings.Compare(rows[a].Hash, rows[b].Hash)
		}
		if result == 0 {
			return tie(a, b)
		}
		return flipIf(desc, result)
	}
}

func writeLowerString(b *strings.Builder, s string, scratch *[256]byte) {
	if len(s) <= len(scratch) {
		for i := range len(s) {
			c := s[i]
			if c >= 0x80 {
				b.WriteString(strings.ToLower(s))
				return
			}
			if c >= 'A' && c <= 'Z' {
				c += 'a' - 'A'
			}
			scratch[i] = c
		}
		b.Write(scratch[:len(s)])
		return
	}
	b.WriteString(strings.ToLower(s))
}

func flipIf(desc bool, result int) int {
	if desc {
		return -result
	}
	return result
}

func compareHashThenTie(rows []*qbt.Torrent, a, b int, hidesHash bool, tie func(a, b int) int) int {
	if hidesHash {
		return tie(a, b)
	}
	if result := strings.Compare(rows[a].Hash, rows[b].Hash); result != 0 {
		return result
	}
	return tie(a, b)
}

type stateSortKey struct {
	trackerPriority int
	statePriority   int
	label           string
}

func stateLowerLabel(state qbt.TorrentState) string {
	switch state {
	case qbt.TorrentStateDownloading:
		return "downloading"
	case qbt.TorrentStateMetaDl:
		return "metadl"
	case qbt.TorrentStateForcedMetaDl:
		return "forcedmetadl"
	case qbt.TorrentStateForcedDl:
		return "forceddl"
	case qbt.TorrentStateAllocating:
		return "allocating"
	case qbt.TorrentStateCheckingDl:
		return "checkingdl"
	case qbt.TorrentStateQueuedDl:
		return "queueddl"
	case qbt.TorrentStateStalledDl:
		return "stalleddl"
	case qbt.TorrentStateUploading:
		return "uploading"
	case qbt.TorrentStateForcedUp:
		return "forcedup"
	case qbt.TorrentStateStoppedDl:
		return "stoppeddl"
	case qbt.TorrentStateStoppedUp:
		return "stoppedup"
	case qbt.TorrentStateQueuedUp:
		return "queuedup"
	case qbt.TorrentStateStalledUp:
		return "stalledup"
	case qbt.TorrentStatePausedDl:
		return "pauseddl"
	case qbt.TorrentStatePausedUp:
		return "pausedup"
	case qbt.TorrentStateCheckingUp:
		return "checkingup"
	case qbt.TorrentStateCheckingResumeData:
		return "checkingresumedata"
	case qbt.TorrentStateMoving:
		return "moving"
	case qbt.TorrentStateError:
		return "error"
	case qbt.TorrentStateMissingFiles:
		return "missingfiles"
	case qbt.TorrentStateUnknown:
		return "unknown"
	default:
		return strings.ToLower(string(state))
	}
}

func stateSortKeyFor(t *qbt.Torrent, h TrackerHealth) stateSortKey {
	label := stateLowerLabel(t.State)
	priority := 10
	switch h {
	case TrackerHealthUnregistered:
		label, priority = "unregistered", 0
	case TrackerHealthDown:
		label, priority = "tracker_down", 1
	case TrackerHealthError:
		label, priority = "tracker_error", 2
	}
	return stateSortKey{
		trackerPriority: priority,
		statePriority:   stateSortPriority(t.State),
		label:           label,
	}
}

func compareStateSortKeys(rows []*qbt.Torrent, ka, kb *stateSortKey, a, b int, desc, hidesHash bool, tie func(a, b int) int) int {
	result := 0
	switch {
	case ka.trackerPriority != kb.trackerPriority:
		result = ka.trackerPriority - kb.trackerPriority
	case ka.statePriority != kb.statePriority:
		result = ka.statePriority - kb.statePriority
	case ka.label != kb.label:
		result = strings.Compare(ka.label, kb.label)
	case rows[a].AddedOn != rows[b].AddedOn:
		result = cmp.Compare(rows[b].AddedOn, rows[a].AddedOn)
	default:
		result = stringutils.CompareFold(rows[a].Name, rows[b].Name)
	}
	if result == 0 {
		return compareHashThenTie(rows, a, b, hidesHash, tie)
	}
	return flipIf(desc, result)
}

func stateOrder(rows []*qbt.Torrent, health func(int) TrackerHealth, desc, hidesHash bool, tie func(a, b int) int, partial bool) func(a, b int) int {
	if partial {
		return func(a, b int) int {
			ka := stateSortKeyFor(rows[a], health(a))
			kb := stateSortKeyFor(rows[b], health(b))
			return compareStateSortKeys(rows, &ka, &kb, a, b, desc, hidesHash, tie)
		}
	}

	keys := make([]stateSortKey, len(rows))
	for i, t := range rows {
		keys[i] = stateSortKeyFor(t, health(i))
	}

	return func(a, b int) int {
		ka, kb := &keys[a], &keys[b]
		result := 0
		switch {
		case ka.trackerPriority != kb.trackerPriority:
			result = ka.trackerPriority - kb.trackerPriority
		case ka.statePriority != kb.statePriority:
			result = ka.statePriority - kb.statePriority
		case ka.label != kb.label:
			result = strings.Compare(ka.label, kb.label)
		case rows[a].AddedOn != rows[b].AddedOn:
			result = cmp.Compare(rows[b].AddedOn, rows[a].AddedOn)
		default:
			result = stringutils.CompareFold(rows[a].Name, rows[b].Name)
		}
		if result == 0 {
			return compareHashThenTie(rows, a, b, hidesHash, tie)
		}
		return flipIf(desc, result)
	}
}

type trackerSortKey struct {
	hasDomain   bool
	displayName string
	domain      string
	normalized  string
	hash        string
}

type trackerCandidateInfo struct {
	lower       string
	hasDomain   bool
	domain      string
	displayName string
}

func (sm *SyncManager) trackerOrder(rows []*qbt.Torrent, desc, hidesHash bool, tie func(a, b int) int, partial bool) func(a, b int) int {
	displayNameMap := sm.getTrackerDisplayNameMap()
	candidateCache := make(map[string]trackerCandidateInfo, 16)

	if partial {
		return func(a, b int) int {
			ka := sm.trackerSortKeyFor(rows[a], displayNameMap, candidateCache)
			kb := sm.trackerSortKeyFor(rows[b], displayNameMap, candidateCache)
			if result := compareTrackerSortKeys(&ka, &kb, desc, hidesHash); result != 0 {
				return result
			}
			return tie(a, b)
		}
	}

	keys := make([]trackerSortKey, len(rows))
	for i, torrent := range rows {
		keys[i] = sm.trackerSortKeyFor(torrent, displayNameMap, candidateCache)
	}

	return func(a, b int) int {
		if result := compareTrackerSortKeys(&keys[a], &keys[b], desc, hidesHash); result != 0 {
			return result
		}
		return tie(a, b)
	}
}

func compareTrackerSortKeys(ka, kb *trackerSortKey, desc, hidesHash bool) int {
	if ka.hasDomain != kb.hasDomain {
		if ka.hasDomain {
			return -1
		}
		return 1
	}

	result := strings.Compare(ka.displayName, kb.displayName)
	if result == 0 {
		result = strings.Compare(ka.domain, kb.domain)
	}
	if result == 0 && !hidesHash {
		result = strings.Compare(ka.normalized, kb.normalized)
		if result == 0 {
			result = strings.Compare(ka.hash, kb.hash)
		}
	}
	if result == 0 {
		return 0
	}
	return flipIf(desc, result)
}

func (sm *SyncManager) trackerSortKeyFor(torrent *qbt.Torrent, displayNameMap map[string]string, candidateCache map[string]trackerCandidateInfo) trackerSortKey {
	key := trackerSortKey{hash: torrent.Hash}

	sm.addTrackerCandidate(&key, torrent.Tracker, displayNameMap, candidateCache)
	for _, tracker := range torrent.Trackers {
		if key.hasDomain {
			break
		}
		sm.addTrackerCandidate(&key, tracker.Url, displayNameMap, candidateCache)
	}

	if key.normalized == "" {
		key.normalized = key.hash
	}
	return key
}

func (sm *SyncManager) addTrackerCandidate(key *trackerSortKey, candidate string, displayNameMap map[string]string, candidateCache map[string]trackerCandidateInfo) {
	if candidate == "" {
		return
	}

	info, ok := candidateCache[candidate]
	if !ok {
		trimmed := strings.TrimSpace(candidate)
		if trimmed != "" {
			info.lower = strings.ToLower(trimmed)
			domain := strings.ToLower(sm.ExtractDomainFromURL(trimmed))
			if domain != "" && domain != "unknown" {
				info.hasDomain = true
				info.domain = domain
				if customName, exists := displayNameMap[domain]; exists {
					info.displayName = strings.ToLower(customName)
				} else {
					info.displayName = domain
				}
			}
		}
		candidateCache[candidate] = info
	}

	if info.lower == "" {
		return
	}
	if key.normalized == "" {
		key.normalized = info.lower
	}
	if !info.hasDomain {
		return
	}
	key.hasDomain = true
	key.domain = info.domain
	key.displayName = info.displayName
}

func timestampOrder(rows []*qbt.Torrent, desc, hidesHash bool, tie func(a, b int) int, partial bool, timestamp func(*qbt.Torrent) int64) func(a, b int) int {
	if partial {
		return func(a, b int) int {
			ta, tb := timestamp(rows[a]), timestamp(rows[b])
			if ta != tb {
				if desc {
					return cmp.Compare(tb, ta)
				}
				return cmp.Compare(ta, tb)
			}
			if pa, pb := stateSortPriority(rows[a].State), stateSortPriority(rows[b].State); pa != pb {
				return cmp.Compare(pa, pb)
			}
			if result := stringutils.CompareFold(rows[a].Name, rows[b].Name); result != 0 {
				return result
			}
			return compareHashThenTie(rows, a, b, hidesHash, tie)
		}
	}

	timestamps := make([]int64, len(rows))
	for i, t := range rows {
		timestamps[i] = timestamp(t)
	}

	return func(a, b int) int {
		ta, tb := timestamps[a], timestamps[b]
		if ta != tb {
			if desc {
				return cmp.Compare(tb, ta)
			}
			return cmp.Compare(ta, tb)
		}
		if pa, pb := stateSortPriority(rows[a].State), stateSortPriority(rows[b].State); pa != pb {
			return cmp.Compare(pa, pb)
		}
		if result := stringutils.CompareFold(rows[a].Name, rows[b].Name); result != 0 {
			return result
		}
		return compareHashThenTie(rows, a, b, hidesHash, tie)
	}
}

func sortByIndex[T any](torrents []T, compare func(aIdx, bIdx int) int) {
	indices := make([]int, len(torrents))
	for idx := range indices {
		indices[idx] = idx
	}

	slices.SortFunc(indices, compare)

	for start := range indices {
		if indices[start] == start {
			continue
		}
		first := torrents[start]
		dst := start
		for indices[dst] != start {
			src := indices[dst]
			torrents[dst] = torrents[src]
			indices[dst] = dst
			dst = src
		}
		torrents[dst] = first
		indices[dst] = dst
	}
}
