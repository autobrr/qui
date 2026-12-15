// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"iter"
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/releases"
)

type snapshotTorrent struct {
	torrent *qbt.Torrent
	read    namedRelease
	size    int64
}

type snapshotKeyLink struct {
	entry int
	next  int
}

type snapshotInstanceIndex struct {
	entries    []snapshotTorrent
	keyHead    map[string]int
	keyLinks   []snapshotKeyLink
	sizeHead   map[int64]int
	sizeNext   []int
	emptyTitle []int
}

func (s *automationSnapshots) instanceIndex(instanceID int) *snapshotInstanceIndex {
	if s == nil || s.index == nil {
		return nil
	}
	return s.index[instanceID]
}

func buildSnapshotInstanceIndex(m matcher, torrents []*qbt.Torrent) *snapshotInstanceIndex {
	capHint := len(torrents) / 2
	idx := &snapshotInstanceIndex{
		entries:  make([]snapshotTorrent, len(torrents)),
		keyHead:  make(map[string]int, capHint),
		keyLinks: make([]snapshotKeyLink, 0, len(torrents)),
		sizeHead: make(map[int64]int, capHint),
		sizeNext: make([]int, len(torrents)),
	}
	var keyBuf [8]string
	for i := len(torrents) - 1; i >= 0; i-- {
		torrent := torrents[i]
		if torrent == nil {
			continue
		}
		read := m.readName(torrent.Name)
		size := searchSourceSize(torrent)
		idx.entries[i] = snapshotTorrent{
			torrent: torrent,
			read:    read,
			size:    size,
		}
		keys := appendSnapshotTitleKeys(keyBuf[:0], m, read)
		if len(keys) == 0 {
			idx.emptyTitle = append(idx.emptyTitle, i)
		} else {
			for _, key := range keys {
				idx.keyLinks = append(idx.keyLinks, snapshotKeyLink{entry: i, next: idx.keyHead[key]})
				idx.keyHead[key] = len(idx.keyLinks)
			}
		}
		if size > 0 {
			idx.sizeNext[i] = idx.sizeHead[size]
			idx.sizeHead[size] = i + 1
		}
	}
	slices.Reverse(idx.emptyTitle)
	return idx
}

func appendSnapshotTitleKeys(dst []string, m matcher, read namedRelease) []string {
	if read.release == nil {
		return dst
	}
	var titleBuf [8]string
	titles := append(m.appendReleaseTitles(titleBuf[:0], read.release, read.rawName), numeralFreeTitle(read.release))
	if read.unresolvedSeason() {
		titles = append(titles, releases.SeasonAsTitle(read.release).Title)
	}
	for _, title := range titles {
		dst = addNormalizedTitle(dst, title)
	}
	if key := seasonlessEpisodeKey(read.release); key != "" && !slices.Contains(dst, key) {
		dst = append(dst, key)
	}
	return dst
}

func candidateQueryTitleKeys(m matcher, target namedRelease, packTitles, aliasTitles []string) (keys []string, emptyTarget bool) {
	keys = m.titleKeys(target)
	emptyTarget = len(keys) == 0
	for _, title := range packTitles {
		if title != "" && !slices.Contains(keys, title) {
			keys = append(keys, title)
		}
	}
	for _, title := range aliasTitles {
		keys = addNormalizedTitle(keys, title)
	}
	return keys, emptyTarget
}

func (idx *snapshotInstanceIndex) appendCandidateIndices(dst []int, queryKeys []string, includeEmptyTitle bool, searchSourceHash infohash.Hash) []int {
	for _, key := range queryKeys {
		for cur := idx.keyHead[key]; cur > 0; cur = idx.keyLinks[cur-1].next {
			dst = append(dst, idx.keyLinks[cur-1].entry)
		}
	}
	if includeEmptyTitle {
		dst = append(dst, idx.emptyTitle...)
	}
	if !searchSourceHash.IsZero() {
		for i := range idx.entries {
			if idx.entries[i].torrent != nil && searchSourceHash.Is(idx.entries[i].torrent.Hash) {
				dst = append(dst, i)
			}
		}
	}
	if len(dst) > 1 {
		slices.Sort(dst)
		dst = slices.Compact(dst)
	}
	return dst
}

func (idx *snapshotInstanceIndex) torrentsBySize(size int64) iter.Seq[*qbt.Torrent] {
	return func(yield func(*qbt.Torrent) bool) {
		for cur := idx.sizeHead[size]; cur > 0; cur = idx.sizeNext[cur-1] {
			if torrent := idx.entries[cur-1].torrent; torrent != nil && !yield(torrent) {
				return
			}
		}
	}
}
