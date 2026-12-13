// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"fmt"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
)

var fuzzTrackerURLs = []string{
	"https://a.example.invalid/announce",
	"https://b.example.invalid/announce?id=1",
	"udp://c.example.invalid:6969/announce",
	"https://A.example.invalid/other",
}

func fuzzTrackerLibrary(data []byte) ([]*qbt.Torrent, *qbt.MainData) {
	mainData := &qbt.MainData{Trackers: map[string][]string{}}
	torrents := make([]*qbt.Torrent, min(len(data), 16))
	for i := range torrents {
		b := data[i]
		t := &qbt.Torrent{Hash: fmt.Sprintf("%040x", i+1)}
		var listed []string
		for u, url := range fuzzTrackerURLs {
			if b>>u&1 == 1 {
				mainData.Trackers[url] = append(mainData.Trackers[url], t.Hash)
				listed = append(listed, url)
			}
		}
		switch pick := int(b >> 4); {
		case pick%4 == 0:
		case pick%4 == 1:
			t.Tracker = "** [DHT] **"
		case len(listed) > 0:
			t.Tracker = listed[pick%len(listed)]
		default:
			t.Tracker = fuzzTrackerURLs[pick%len(fuzzTrackerURLs)]
		}
		t.TrackersCount = int64(len(listed) + int(b>>7))
		torrents[i] = t
	}
	return torrents, mainData
}

func FuzzTrackersAreTheSameWithOrWithoutTheMapping(f *testing.F) {
	f.Add([]byte{0x23, 0x01, 0x30, 0x80, 0x00})
	f.Add([]byte{0xff, 0x7c, 0x15, 0x2a})
	f.Add([]byte("torrents on several trackers"))
	f.Fuzz(func(t *testing.T, data []byte) {
		torrents, mainData := fuzzTrackerLibrary(data)
		mapping := (&SyncManager{}).trackerMappingFromMainData(torrents, mainData)
		trackersOf := func(domainToHashes map[string]map[string]struct{}, hashToDomains map[string][]string) [][]string {
			domains := make([][]string, len(torrents))
			resolveTrackers(torrentCountsInput{
				torrents:       torrents,
				domainToHashes: domainToHashes,
				trackers:       trackerSources{mapping: hashToDomains, mainData: mainData, extractDomain: ExtractDomainFromURL},
			}, func(i int, domain, _ string) {
				domains[i] = append(domains[i], domain)
			}, func(i int) {
				domains[i] = append(domains[i], "")
			})
			for _, d := range domains {
				slices.Sort(d)
			}
			return domains
		}
		without := trackersOf(nil, nil)
		with := trackersOf(mapping.DomainToHashes, mapping.filterDomains())
		for i, t0 := range torrents {
			if !slices.Equal(with[i], without[i]) {
				t.Fatalf("torrent %d (tracker %q, list %v) has Trackers %v with the mapping and %v without", i, t0.Tracker, mainData.Trackers, with[i], without[i])
			}
		}
	})
}

func fuzzSidebarLibrary(data []byte) ([]qbt.Torrent, map[string]map[string]struct{}, trackerSources, *TrackerHealthSnapshot) {
	categories := []string{"", "movies", "movies/extra", "movies-extra", "tv", "movies/extra/deep"}
	tags := []string{"", "keep", "keep, other", " , ", "other", "keep,other", " keep "}
	healths := []TrackerHealth{"", TrackerHealthUnregistered, TrackerHealthDown, TrackerHealthError}
	states := qbt.KnownTorrentStates()
	mapping := map[string]map[string]struct{}{}
	mainData := &qbt.MainData{Trackers: map[string][]string{}}
	exclusions := map[string]map[string]struct{}{}
	byHash := map[string]TrackerHealth{}
	torrents := make([]qbt.Torrent, min(len(data)/3, 24))
	for i := range torrents {
		a, b, c := data[3*i], data[3*i+1], data[3*i+2]
		t := qbt.Torrent{
			Hash:     fmt.Sprintf("%040x", i+1),
			State:    states[int(a)%len(states)],
			Category: categories[int(b)%len(categories)],
			Tags:     tags[int(b/8)%len(tags)],
			Size:     int64(a) + 1,
		}
		switch c % 6 {
		case 0:
			t.Tracker, t.TrackersCount = "https://a.example.invalid/announce", 1
			mapping[t.Hash] = map[string]struct{}{"a.example.invalid": {}}
		case 1:
			t.Tracker, t.TrackersCount = "https://b.example.invalid/announce", 2
			mapping[t.Hash] = map[string]struct{}{"b.example.invalid": {}, "c.example.invalid": {}}
		case 2:
			t.Tracker, t.TrackersCount = "https://a.example.invalid/announce", 1
		case 3:
			t.TrackersCount = 1
			mainData.Trackers["https://d.example.invalid/announce"] = append(mainData.Trackers["https://d.example.invalid/announce"], t.Hash)
		case 4:
		default:
			t.Tracker = "** [DHT] **"
		}
		if c&0x80 != 0 {
			if exclusions["a.example.invalid"] == nil {
				exclusions["a.example.invalid"] = map[string]struct{}{}
			}
			exclusions["a.example.invalid"][t.Hash] = struct{}{}
		}
		if health := healths[int(c>>3)%len(healths)]; health != "" {
			byHash[t.Hash] = health
		}
		torrents[i] = t
	}
	return torrents, mapping, trackerSources{exclusions: exclusions, mainData: mainData, extractDomain: ExtractDomainFromURL}, NewTrackerHealthSnapshot(byHash)
}

func FuzzSidebarCountsEqualRows(f *testing.F) {
	f.Add([]byte{0, 24, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 0x85})
	f.Add([]byte{7, 30, 0x88, 9, 19, 0x11, 4, 43, 3})
	f.Add([]byte("a library for the sidebar counts"))
	f.Fuzz(func(t *testing.T, data []byte) {
		torrents, domains, sources, health := fuzzSidebarLibrary(data)
		mapping := &ValidatedTrackerMapping{HashToDomains: domains, DomainToHashes: byDomain(domains)}
		for _, useSubcategories := range []bool{false, true} {
			counts := countTorrents(torrentCountsInput{
				torrents:         torrentRefs(torrents),
				useSubcategories: useSubcategories,
				health:           health,
				domainToHashes:   mapping.DomainToHashes,
				trackers:         sources,
			}).counts
			rowSources := sources
			rowSources.mapping = mapping.filterDomains()
			rows := func(filters FilterOptions) int {
				rule := newTorrentListRule(filters, health, useSubcategories, rowSources)
				n := 0
				for i := range torrents {
					if rule.match(&torrents[i]) {
						n++
					}
				}
				return n
			}
			check := func(entry string, want int, filters FilterOptions) {
				if got := rows(filters); got != want {
					t.Fatalf("subcategories %t: the sidebar counts %d for %s, and its filter shows %d rows", useSubcategories, want, entry, got)
				}
			}
			for status, n := range counts.Status {
				check("status "+status, n, FilterOptions{Status: []string{status}})
			}
			for category, n := range counts.Categories {
				check(fmt.Sprintf("category %q", category), n, FilterOptions{Categories: []string{category}})
			}
			for tag, n := range counts.Tags {
				check(fmt.Sprintf("tag %q", tag), n, FilterOptions{Tags: []string{tag}})
			}
			for tracker, n := range counts.Trackers {
				check(fmt.Sprintf("tracker %q", tracker), n, FilterOptions{Trackers: []string{tracker}})
			}
		}
	})
}
