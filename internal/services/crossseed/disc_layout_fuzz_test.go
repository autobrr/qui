// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"

	"github.com/autobrr/qui/pkg/releases"
)

func discLayoutName(words []string, season, episode uint8, tags uint8) string {
	parts := append([]string(nil), words...)
	switch {
	case season > 0 && episode > 0:
		parts = append(parts, fmt.Sprintf("S%02dE%02d", season, episode))
	case season > 0:
		parts = append(parts, fmt.Sprintf("S%02d", season))
	case episode > 0:
		parts = append(parts, fmt.Sprintf("E%02d", episode))
	}
	if tags&1 != 0 {
		parts = append(parts, "2009")
	}
	if tags&2 != 0 {
		parts = append(parts, "1080p", "BluRay")
	}
	if tags&4 != 0 {
		parts = append(parts, "FLAC")
	}
	name := strings.Join(parts, ".")
	if tags&8 != 0 {
		name += "-NOGRP"
	}
	return name
}

func discLayoutFiles(name string, layout, extras uint8, discSize, extraSize uint32) qbt.TorrentFiles {
	files := make(qbt.TorrentFiles, 0, 1+int(extras%4))
	disc := []string{"VIDEO_TS/VTS_01_1.VOB", "BDMV/STREAM/00000.m2ts", "video_ts/VTS_01_1.VOB", `BDMV\STREAM\00001.m2ts`}[int(layout)%4]
	files = append(files, qbt.TorrentFile{Name: name + "/" + disc, Size: int64(discSize) + 1})
	for i := range int(extras % 4) {
		files = append(files, qbt.TorrentFile{Name: fmt.Sprintf("%s/Extras/track%02d.%s", name, i, []string{"flac", "mkv", "nfo", "mp3"}[i]), Size: int64(extraSize)})
	}
	return files
}

func FuzzDiscLayoutAlwaysClassifiesAsVideo(f *testing.F) {
	f.Add("Quiet Harbor", uint8(0), uint8(0), uint8(0), uint8(0), uint8(0), uint32(4<<20), uint32(0), uint8(0))
	f.Add("Quiet Harbor", uint8(0), uint8(0), uint8(3), uint8(1), uint8(1), uint32(4<<20), uint32(9<<20), uint8(0))
	f.Add("Night Shift", uint8(2), uint8(0), uint8(10), uint8(1), uint8(1), uint32(1<<20), uint32(50<<20), uint8(0))
	f.Add("Night Shift", uint8(1), uint8(4), uint8(8), uint8(0), uint8(0), uint32(1<<20), uint32(0), uint8(0))
	f.Add("Stone Gate Live", uint8(0), uint8(0), uint8(12), uint8(2), uint8(1), uint32(1<<20), uint32(80<<20), uint8(0))
	f.Add("Stone Gate", uint8(0), uint8(0), uint8(11), uint8(1), uint8(0), uint32(1<<20), uint32(0), uint8(3))
	f.Add("Paper Moon", uint8(3), uint8(0), uint8(2), uint8(3), uint8(3), uint32(1<<20), uint32(1<<30), uint8(4))
	parser := NewReleaseCache()
	types := []rls.Type{rls.Unknown, rls.Movie, rls.Episode, rls.Music, rls.Audiobook, rls.Education, rls.Game}
	f.Fuzz(func(t *testing.T, raw string, season, episode, tags, layout, extras uint8, discSize, extraSize uint32, override uint8) {
		words := titleWords(raw)
		if len(words) == 0 {
			return
		}
		name := discLayoutName(words, season%40, episode%40, tags)
		parsed := parser.Parse(name)
		release := *parsed
		if forced := types[int(override)%len(types)]; forced != rls.Unknown {
			release.Type = forced
		}
		if releases.DetermineContentType(&release).ContentType == releases.ContentTypeAdult {
			return
		}
		files := discLayoutFiles(name, layout, extras, discSize, extraSize)
		want := "movie"
		if release.Series > 0 || release.Episode > 0 || release.Type == rls.Series || release.Type == rls.Episode {
			want = "tv"
		}
		if got := DetermineContentTypeWithFiles(&release, files).ContentType; got != want {
			t.Fatalf("%q (Type %s, S%dE%d) with files %v classifies as %q, want %q", name, release.Type, release.Series, release.Episode, files, got, want)
		}
	})
}
