// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"fmt"
	"reflect"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
)

const fuzzInfinityETA int64 = 8640000

func fuzzSortRows(data []byte) []qbt.Torrent {
	words := []string{"alpha", "Alpha", "beta"}
	names := []string{"Show.S01", "show.s01", "Film.2020", "ALBUM", "Album", "Ärger", "ärger"}
	states := []qbt.TorrentState{
		qbt.TorrentStateUploading, qbt.TorrentStateStalledUp, qbt.TorrentStateDownloading,
		qbt.TorrentStateStoppedDl, qbt.TorrentStateError, qbt.TorrentStateQueuedDl, "futureState",
	}
	trackers := []string{
		"https://tracker.example.invalid/announce",
		"https://TRACKER.example.invalid/announce",
		"udp://other.example.invalid:6969/announce",
		"",
		"** [DHT] **",
	}
	torrents := make([]qbt.Torrent, min(len(data)/2, 12))
	for i := range torrents {
		a, b := data[2*i], data[2*i+1]
		v := reflect.ValueOf(&torrents[i]).Elem()
		for f := range v.NumField() {
			n := int(a>>(f%5)^b>>(f%3)) % 3
			switch field := v.Field(f); field.Kind() {
			case reflect.Int64:
				field.SetInt(int64(n))
			case reflect.Float64:
				field.SetFloat(float64(n) / 4)
			case reflect.Bool:
				field.SetBool(n == 0)
			case reflect.String:
				field.SetString(words[n])
			default:
			}
		}
		t := &torrents[i]
		t.Hash = fmt.Sprintf("%02x%038x", b, i)
		t.Name = names[int(a)%len(names)]
		t.State = states[int(b)%len(states)]
		t.Tracker = trackers[int(a>>3)%len(trackers)]
		t.Priority = int64(b % 4)
		t.ETA = int64(b>>2) % 5
		if a%3 == 0 {
			t.ETA = fuzzInfinityETA
		}
		base := int64(1_700_000_000)
		step := int64(a % 3)
		t.AddedOn = base + step*3600
		t.LastActivity = base + step*600
		t.CompletionOn = base + step*3600
		t.SeenComplete = base + step*3600
		if step == 0 {
			t.CompletionOn, t.SeenComplete = -1, 0
		}
	}
	return torrents
}

func fuzzSortHealth(rows []qbt.Torrent, data []byte) *TrackerHealthSnapshot {
	healths := []TrackerHealth{"", TrackerHealthUnregistered, TrackerHealthDown, TrackerHealthError}
	byHash := make(map[string]TrackerHealth, len(rows))
	for i, t := range rows {
		if health := healths[int(data[2*i]>>5)%len(healths)]; health != "" {
			byHash[t.Hash] = health
		}
	}
	return NewTrackerHealthSnapshot(byHash)
}

func rotateRows[T any](rows []T, by uint8) []T {
	if len(rows) == 0 {
		return rows
	}
	k := int(by) % len(rows)
	out := slices.Concat(rows[k:], rows[:k])
	if by%2 == 1 {
		slices.Reverse(out)
	}
	return out
}

func sortedHashes(sm *SyncManager, rows []qbt.Torrent, column string, desc bool, health *TrackerHealthSnapshot) []string {
	refs := torrentRefs(slices.Clone(rows))
	sm.sortTorrents(refs, column, desc, true, health, false)
	hashes := make([]string, len(refs))
	for i, t := range refs {
		hashes[i] = t.Hash
	}
	return hashes
}

func FuzzSortTorrentsGivesOneOrderForEachInputOrder(f *testing.F) {
	f.Add([]byte{0, 0, 3, 0, 6, 0, 9, 0}, uint8(1))
	f.Add([]byte{1, 7, 1, 3, 1, 5, 2, 2, 4, 9}, uint8(3))
	f.Add([]byte("a library of torrents with ties"), uint8(2))
	f.Fuzz(func(t *testing.T, data []byte, by uint8) {
		rows := fuzzSortRows(data)
		health := fuzzSortHealth(rows, data)
		sm := &SyncManager{}
		for _, column := range sortGoldenColumns() {
			for _, desc := range []bool{false, true} {
				want := sortedHashes(sm, rows, column, desc, health)
				if got := sortedHashes(sm, rotateRows(rows, by), column, desc, health); !slices.Equal(got, want) {
					t.Fatalf("sort by %s (desc %t) of the rows in another order gives %v, want %v", column, desc, got, want)
				}
			}
		}
	})
}

func FuzzSortTorrentsKeepsUnqueuedAndInfiniteETALast(f *testing.F) {
	f.Add([]byte{0, 0, 3, 1, 1, 2, 4, 3})
	f.Add([]byte{3, 4, 1, 9, 2, 12, 6, 7, 5, 1})
	f.Add([]byte("queued and stalled torrents"))
	f.Fuzz(func(t *testing.T, data []byte) {
		rows := fuzzSortRows(data)
		byHash := make(map[string]*qbt.Torrent, len(rows))
		for i := range rows {
			byHash[rows[i].Hash] = &rows[i]
		}
		sm := &SyncManager{}
		for _, desc := range []bool{false, true} {
			checkLast := func(column string, value func(*qbt.Torrent) int64, last func(int64) bool, ordered func(x, y int64) bool) {
				hashes := sortedHashes(sm, rows, column, desc, nil)
				for i := 1; i < len(hashes); i++ {
					x, y := value(byHash[hashes[i-1]]), value(byHash[hashes[i]])
					switch {
					case last(x) && !last(y):
						t.Fatalf("sort by %s (desc %t) puts %d before %d: %v", column, desc, x, y, hashes)
					case !last(x) && !last(y) && x != y && !ordered(x, y):
						t.Fatalf("sort by %s (desc %t) puts %d before %d", column, desc, x, y)
					}
				}
			}
			checkLast("priority", func(t *qbt.Torrent) int64 { return t.Priority },
				func(p int64) bool { return p == 0 },
				func(x, y int64) bool { return (x > y) != desc })
			checkLast("eta", func(t *qbt.Torrent) int64 { return t.ETA },
				func(eta int64) bool { return eta == fuzzInfinityETA },
				func(x, y int64) bool { return (x < y) != desc })
		}
	})
}

func FuzzUnifiedSortMatchesSingleInstanceSort(f *testing.F) {
	f.Add([]byte{0, 0, 3, 1, 6, 2, 9, 3, 12, 4}, uint8(1))
	f.Add([]byte{1, 7, 1, 3, 1, 5, 2, 2, 4, 9, 33, 70}, uint8(4))
	f.Add([]byte("two instances share these torrents"), uint8(3))
	f.Fuzz(func(t *testing.T, data []byte, by uint8) {
		rows := map[int][]qbt.Torrent{1: fuzzSortRows(data), 2: fuzzSortRows(rotateRows(data, by))}
		for i := range rows[2] {
			rows[2][i].Hash = rows[1][i].Hash
		}
		names := map[int]string{1: "b", 2: "a"}
		healths := map[int]*TrackerHealthSnapshot{1: fuzzSortHealth(rows[1], data), 2: fuzzSortHealth(rows[2], rotateRows(data, by))}
		sm := &SyncManager{trackerHealthCache: healths}
		views := func(ids ...int) []CrossInstanceTorrentView {
			var out []CrossInstanceTorrentView
			for _, id := range ids {
				for _, t := range torrentRefs(slices.Clone(rows[id])) {
					out = append(out, CrossInstanceTorrentView{TorrentView: &TorrentView{Torrent: t}, InstanceID: id, InstanceName: names[id]})
				}
			}
			return out
		}
		unified := func(rows []CrossInstanceTorrentView, column string, desc bool) []string {
			sm.sortCrossInstanceTorrents(rows, column, desc, false)
			out := make([]string, len(rows))
			for i, row := range rows {
				out[i] = fmt.Sprintf("%d/%s", row.InstanceID, row.Hash)
			}
			return out
		}
		for _, column := range append(sortGoldenColumns(), "instance") {
			for _, desc := range []bool{false, true} {
				both := unified(views(1, 2), column, desc)
				if again := unified(rotateRows(views(1, 2), by), column, desc); !slices.Equal(again, both) {
					t.Fatalf("unified sort by %s (desc %t) of the rows in another order gives %v, want %v", column, desc, again, both)
				}
				singleColumn, singleDesc := column, desc
				if column == "instance" {
					singleColumn, singleDesc = "name", false
				}
				for _, id := range []int{1, 2} {
					want := sortedHashes(sm, rows[id], singleColumn, singleDesc, healths[id])
					for i, hash := range want {
						want[i] = fmt.Sprintf("%d/%s", id, hash)
					}
					if got := unified(views(id), column, desc); !slices.Equal(got, want) {
						t.Fatalf("unified sort by %s (desc %t) of instance %d alone gives %v, the single-instance sort %v", column, desc, id, got, want)
					}
					var among []string
					for _, row := range both {
						if row[0] == byte('0'+id) {
							among = append(among, row)
						}
					}
					if !slices.Equal(among, want) {
						t.Fatalf("unified sort by %s (desc %t) puts the rows of instance %d in the order %v, the single-instance sort %v", column, desc, id, among, want)
					}
				}
			}
		}
	})
}
