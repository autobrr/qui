// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"reflect"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/pkg/stringutils"
)

var torrentSortFields = func() map[string]int {
	typ := reflect.TypeFor[qbt.Torrent]()
	fields := make(map[string]int, typ.NumField())
	for i := range typ.NumField() {
		field := typ.Field(i)
		name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if name == "" || name == "-" {
			continue
		}
		if k := field.Type.Kind(); k == reflect.Int64 || k == reflect.Float64 || k == reflect.Bool || k == reflect.String {
			fields[name] = i
		}
	}
	return fields
}()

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
	sortByIndex(torrents, sm.torrentOrder(torrents, health, sortColumnFor(column, hidesHash), desc, hidesHash, tie))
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
		sortByIndex(torrents, sm.torrentOrder(rows, health, column, desc, hidesHash, tie))
		return
	}
	byName := sm.torrentOrder(rows, health, "name", false, hidesHash, tie)
	sortByIndex(torrents, func(a, b int) int {
		return cmp.Or(flipIf(desc, compareInstance(a, b)), byName(a, b))
	})
}

func (sm *SyncManager) torrentOrder(rows []*qbt.Torrent, health func(int) TrackerHealth, column string, desc, hidesHash bool, tie func(a, b int) int) func(a, b int) int {
	switch column {
	case "name":
		lowered := make([]string, len(rows))
		for i, t := range rows {
			lowered[i] = strings.ToLower(t.Name)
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
	case "state":
		return stateOrder(rows, health, desc, hidesHash, tie)
	case "tracker":
		return sm.trackerOrder(rows, desc, hidesHash, tie)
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
		return timestampOrder(rows, desc, hidesHash, tie, func(t *qbt.Torrent) int64 { return t.LastActivity / 60 })
	case "added_on":
		return timestampOrder(rows, desc, hidesHash, tie, func(t *qbt.Torrent) int64 { return t.AddedOn })
	case "completion_on":
		return timestampOrder(rows, desc, hidesHash, tie, func(t *qbt.Torrent) int64 { return NormalizeCompletionTimestamp(t.CompletionOn) })
	case "seen_complete":
		return timestampOrder(rows, desc, hidesHash, tie, func(t *qbt.Torrent) int64 { return NormalizeCompletionTimestamp(t.SeenComplete) })
	}

	index, ok := torrentSortFields[column]
	if !ok {
		index = torrentSortFields["name"]
	}
	field := func(i int) reflect.Value { return reflect.ValueOf(rows[i]).Elem().Field(index) }
	switch reflect.TypeFor[qbt.Torrent]().Field(index).Type.Kind() {
	case reflect.String:
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) string { return field(i).String() })
	case reflect.Float64:
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) float64 { return field(i).Float() })
	case reflect.Bool:
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) int {
			if field(i).Bool() {
				return 1
			}
			return 0
		})
	default:
		return fieldOrder(rows, desc, hidesHash, tie, func(i int) int64 { return field(i).Int() })
	}
}

func fieldOrder[K cmp.Ordered](rows []*qbt.Torrent, desc, hidesHash bool, tie func(a, b int) int, key func(int) K) func(a, b int) int {
	keys := make([]K, len(rows))
	for i := range keys {
		keys[i] = key(i)
	}
	return func(a, b int) int {
		result := cmp.Compare(keys[a], keys[b])
		if result == 0 && !hidesHash {
			result = strings.Compare(rows[a].Hash, rows[b].Hash)
		}
		if result == 0 {
			return tie(a, b)
		}
		return flipIf(desc, result)
	}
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

func stateOrder(rows []*qbt.Torrent, health func(int) TrackerHealth, desc, hidesHash bool, tie func(a, b int) int) func(a, b int) int {
	type stateSortKey struct {
		trackerPriority int
		statePriority   int
		label           string
	}

	loweredStates := make(map[qbt.TorrentState]string, 16)
	keys := make([]stateSortKey, len(rows))
	for i, t := range rows {
		label, ok := loweredStates[t.State]
		if !ok {
			label = strings.ToLower(string(t.State))
			loweredStates[t.State] = label
		}
		priority := 10
		switch health(i) {
		case TrackerHealthUnregistered:
			label, priority = "unregistered", 0
		case TrackerHealthDown:
			label, priority = "tracker_down", 1
		case TrackerHealthError:
			label, priority = "tracker_error", 2
		}
		keys[i] = stateSortKey{
			trackerPriority: priority,
			statePriority:   stateSortPriority(t.State),
			label:           label,
		}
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

func (sm *SyncManager) trackerOrder(rows []*qbt.Torrent, desc, hidesHash bool, tie func(a, b int) int) func(a, b int) int {
	displayNameMap := sm.getTrackerDisplayNameMap()

	keys := make([]trackerSortKey, len(rows))
	for i, torrent := range rows {
		keys[i] = sm.trackerSortKeyFor(torrent, displayNameMap)
	}

	return func(a, b int) int {
		ka, kb := &keys[a], &keys[b]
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
			return tie(a, b)
		}
		return flipIf(desc, result)
	}
}

func (sm *SyncManager) trackerSortKeyFor(torrent *qbt.Torrent, displayNameMap map[string]string) trackerSortKey {
	key := trackerSortKey{hash: torrent.Hash}

	sm.addTrackerCandidate(&key, torrent.Tracker, displayNameMap)
	for _, tracker := range torrent.Trackers {
		if key.hasDomain {
			break
		}
		sm.addTrackerCandidate(&key, tracker.Url, displayNameMap)
	}

	if key.normalized == "" {
		key.normalized = key.hash
	}
	return key
}

func (sm *SyncManager) addTrackerCandidate(key *trackerSortKey, candidate string, displayNameMap map[string]string) {
	candidate = strings.TrimSpace(candidate)
	if candidate == "" {
		return
	}

	lowerCandidate := strings.ToLower(candidate)
	if key.normalized == "" {
		key.normalized = lowerCandidate
	}

	domain := strings.ToLower(sm.ExtractDomainFromURL(candidate))
	if domain == "" || domain == "unknown" {
		return
	}

	key.hasDomain = true
	key.domain = domain
	if customName, ok := displayNameMap[domain]; ok {
		key.displayName = strings.ToLower(customName)
	} else {
		key.displayName = domain
	}
}

func timestampOrder(rows []*qbt.Torrent, desc, hidesHash bool, tie func(a, b int) int, timestamp func(*qbt.Torrent) int64) func(a, b int) int {
	type timestampSortKey struct {
		timestamp     int64
		statePriority int
	}

	keys := make([]timestampSortKey, len(rows))
	for i, t := range rows {
		keys[i] = timestampSortKey{
			timestamp:     timestamp(t),
			statePriority: stateSortPriority(t.State),
		}
	}

	return func(a, b int) int {
		ka, kb := &keys[a], &keys[b]
		if ka.timestamp != kb.timestamp {
			if desc {
				return cmp.Compare(kb.timestamp, ka.timestamp)
			}
			return cmp.Compare(ka.timestamp, kb.timestamp)
		}
		if ka.statePriority != kb.statePriority {
			return cmp.Compare(ka.statePriority, kb.statePriority)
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
