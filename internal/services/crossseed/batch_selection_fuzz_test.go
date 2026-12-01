// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

func batchSelectionName(words []string, title, numbering, episode, tags uint8) string {
	titles := [][]string{words, {"Quiet", "Coast"}, {"Silent", "Shore"}}
	parts := slices.Clone(titles[int(title)%len(titles)])
	switch numbering % 4 {
	case 1:
		parts = append(parts, fmt.Sprintf("S02E%02d", int(episode)%12+1))
	case 2:
		parts = append(parts, "-", fmt.Sprintf("%02d", int(episode)%12+1))
	case 3:
		parts = append(parts, "S02")
	}
	if tags&1 != 0 {
		parts = append(parts, "2020")
	}
	parts = append(parts, []string{"1080p", "720p"}[int(tags>>1)%2], []string{"BluRay.x264", "WEB.h264"}[int(tags>>2)%2])
	name := strings.Join(parts, " ")
	if tags&8 == 0 {
		name = strings.ReplaceAll(strings.ReplaceAll(name, " - ", " "), " ", ".")
	}
	if tags&16 == 0 {
		name += "-GRP"
	}
	return name
}

func FuzzBatchSelectsEveryCandidateThePairMatcherAccepts(f *testing.F) {
	f.Add("Quiet Coast", uint8(1), uint8(0), uint8(0), uint8(1), uint8(2), uint8(0), uint8(0), uint8(17), uint16(1000), uint16(0))
	f.Add("Harbor Watch", uint8(0), uint8(2), uint8(24), uint8(10), uint8(0), uint8(1), uint8(0), uint8(10), uint16(1000), uint16(0))
	f.Add("Quiet Coast", uint8(1), uint8(0), uint8(0), uint8(1), uint8(1), uint8(0), uint8(0), uint8(3), uint16(1000), uint16(0))
	f.Add("Harbor Watch", uint8(0), uint8(1), uint8(3), uint8(4), uint8(0), uint8(1), uint8(3), uint8(4), uint16(800), uint16(0))
	f.Add("Harbor Watch", uint8(0), uint8(1), uint8(3), uint8(4), uint8(0), uint8(1), uint8(3), uint8(4), uint16(800), uint16(5))
	f.Add("Stone Gate", uint8(0), uint8(3), uint8(0), uint8(6), uint8(0), uint8(3), uint8(0), uint8(22), uint16(1200), uint16(0))
	f.Fuzz(func(t *testing.T, raw string, sourceTitle, sourceNumbering, sourceEpisode, sourceTags, copyTitle, copyNumbering, copyEpisode, copyTags uint8, size, sizeDelta uint16) {
		words := titleWords(raw)
		if len(words) == 0 {
			return
		}
		sourceName := batchSelectionName(words, sourceTitle, sourceNumbering, sourceEpisode, sourceTags)
		copyName := batchSelectionName(words, copyTitle, copyNumbering, copyEpisode, copyTags)
		sourceFiles := cmFile(sourceName+".mkv", int64(size)+1)
		copyFiles := cmFile(copyName+".mkv", int64(size)+1+int64(sizeDelta%3))
		views := []qbittorrent.CrossInstanceTorrentView{
			withTotalSize(crossMatchTorrent(1, crossA, sourceName, "/data/a", "/data/a/"+sourceName+".mkv", sourceFiles)).view,
			withTotalSize(crossMatchTorrent(1, crossB, copyName, "/data/b", "/data/b/"+copyName+".mkv", copyFiles)).view,
		}
		sm := &tierSyncManager{
			files:      map[string]qbt.TorrentFiles{crossA: sourceFiles, crossB: copyFiles},
			candidates: map[int][]qbittorrent.CrossInstanceTorrentView{1: views},
		}
		svc := testService(t, Parts{Sync: sm, Instances: newOrderedInstanceStore(&models.Instance{ID: 1, Name: "one", IsActive: true})})

		reads := svc.readLocalTorrents(t.Context(), 1, viewTorrents(views))
		idx := svc.buildIndexFromViews(views, false, reads)
		m := svc.matcher()
		source, candidate := views[0].Torrent, views[1].Torrent
		sourceRead := reads.read(m, 1, source)
		verdict := m.matchVerdict(sourceRead, reads.read(m, 1, candidate),
			matchEvidence{SourceSize: searchSourceSize(source), CandidateSize: searchSourceSize(candidate)}, localMatchPolicy)
		if !verdict.Matched {
			return
		}
		picks := svc.selectCandidates(source, sourceRead, idx, true)
		if !slices.ContainsFunc(picks, func(pick *candidatePick) bool { return pick.entry.hash == crossB }) {
			t.Fatalf("the pair matcher accepts %q (%d bytes) as a copy of %q (%d bytes), but the batch never selects it", copyName, searchSourceSize(candidate), sourceName, searchSourceSize(source))
		}
	})
}
