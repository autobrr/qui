// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
)

type fuzzTorrentInfo struct {
	Name        string `bencode:"name"`
	PieceLength int    `bencode:"piece length"`
	Pieces      string `bencode:"pieces"`
	Length      int    `bencode:"length"`
}

type fuzzTorrentFile struct {
	Announce     string          `bencode:"announce,omitempty"`
	AnnounceList [][]string      `bencode:"announce-list,omitempty"`
	Info         fuzzTorrentInfo `bencode:"info"`
}

var (
	fuzzTrackerHosts = []string{"alpha.example", "beta.example", "gamma.test", "tracker.delta.example"}
	fuzzTrackerForms = []string{"https://%s/announce", "udp://%s:6969/announce", "http://%s:8080/announce", "%s", " ", ""}
)

func fuzzTrackerURL(b byte) string {
	form := fuzzTrackerForms[int(b)/len(fuzzTrackerHosts)%len(fuzzTrackerForms)]
	if form == " " || form == "" {
		return form
	}
	return fmt.Sprintf(form, fuzzTrackerHosts[int(b)%len(fuzzTrackerHosts)])
}

func exportFilenameFor(t *testing.T, file fuzzTorrentFile, working string) string {
	t.Helper()
	data, err := bencode.Marshal(file)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	torrent := qbt.Torrent{Hash: "abcdef0123456789abcdef0123456789abcdef01", Name: file.Info.Name, Tracker: working}
	sm := &stubBackupSyncManager{exportData: data, exportName: file.Info.Name, exportTrack: hostFromURL(working)}
	svc := &Service{reader: sm}
	var elapsed time.Duration
	exported, err := svc.exportBackupTorrent(t.Context(), job{instanceID: 1}, torrent, false, &elapsed)
	if err != nil {
		t.Fatalf("export: %v", err)
	}
	return exported.filename
}

func FuzzArchiveTrackerDomainIgnoresTierOrderAndWorkingTracker(f *testing.F) {
	f.Add([]byte{0, 0xff, 5}, byte(0), uint64(1), byte(0), byte(2))
	f.Add([]byte{6, 0}, byte(0xff), uint64(7), byte(0), byte(1))
	f.Add([]byte{1, 2, 3, 0xff, 0}, byte(5), uint64(3), byte(2), byte(0))
	f.Add([]byte{20, 21, 0xff, 1}, byte(2), uint64(9), byte(0), byte(1))
	f.Add([]byte{}, byte(1), uint64(0), byte(0), byte(0))
	f.Add([]byte{}, byte(0xff), uint64(0), byte(0), byte(0))
	f.Fuzz(func(t *testing.T, tiers []byte, announce byte, permSeed uint64, workingA, workingB byte) {
		file := fuzzTorrentFile{Info: fuzzTorrentInfo{Name: "Synthetic.Show.S01.1080p.WEB-DL-GRP", PieceLength: 16384, Pieces: string(make([]byte, 20)), Length: 1}}
		if announce != 0xff {
			file.Announce = fuzzTrackerURL(announce)
		}
		var urls []string
		if file.Announce != "" {
			urls = append(urls, file.Announce)
		}
		tier := []string{}
		for _, b := range tiers {
			if b == 0xff {
				file.AnnounceList = append(file.AnnounceList, tier)
				tier = []string{}
				continue
			}
			url := fuzzTrackerURL(b)
			tier = append(tier, url)
			urls = append(urls, url)
		}
		if len(tier) > 0 {
			file.AnnounceList = append(file.AnnounceList, tier)
		}
		var working []string
		for _, url := range urls {
			if hostFromURL(url) != "" {
				working = append(working, url)
			}
		}
		pick := func(b byte) string {
			if len(working) == 0 {
				return ""
			}
			return working[int(b)%len(working)]
		}

		want := exportFilenameFor(t, file, pick(workingA))

		rng := rand.New(rand.NewPCG(permSeed, permSeed^0x9e3779b97f4a7c15))
		shuffled := file
		shuffled.AnnounceList = make([][]string, len(file.AnnounceList))
		for i, tier := range file.AnnounceList {
			shuffled.AnnounceList[i] = slices.Clone(tier)
			rng.Shuffle(len(tier), func(a, b int) {
				shuffled.AnnounceList[i][a], shuffled.AnnounceList[i][b] = shuffled.AnnounceList[i][b], shuffled.AnnounceList[i][a]
			})
		}
		if got := exportFilenameFor(t, shuffled, pick(workingB)); got != want {
			t.Fatalf("announce %q, tiers %q, working %q: archive name %q; tiers %q, working %q: %q", file.Announce, file.AnnounceList, pick(workingA), want, shuffled.AnnounceList, pick(workingB), got)
		}
	})
}
