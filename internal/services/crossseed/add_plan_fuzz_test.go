// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"fmt"
	"path"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
)

func addPlanLandingPath(plan crossSeedAddPlan, savePath, name string) string {
	savePath = cmp.Or(plan.savePathOverride, savePath)
	switch plan.contentLayout {
	case "Subfolder":
		if plan.sourceRoot == "" {
			base := path.Base(name)
			return path.Join(savePath, strings.TrimSuffix(base, path.Ext(base)), name)
		}
	case "NoSubfolder":
		if _, rest, ok := strings.Cut(name, "/"); ok {
			return path.Join(savePath, rest)
		}
	}
	return path.Join(savePath, name)
}

func FuzzAddPlanLandsTheSourceFilesInTheMatchedFolder(f *testing.F) {
	f.Add(uint8(1), uint8(0), uint8(1), uint8(0))
	f.Add(uint8(1), uint8(0), uint8(0), uint8(0))
	f.Add(uint8(2), uint8(0), uint8(1), uint8(3))
	f.Add(uint8(2), uint8(0), uint8(0), uint8(2))
	f.Add(uint8(0), uint8(1), uint8(0), uint8(0))
	f.Add(uint8(2), uint8(1), uint8(0), uint8(2))
	f.Add(uint8(2), uint8(2), uint8(1), uint8(1))
	f.Add(uint8(1), uint8(2), uint8(0), uint8(0))
	f.Fuzz(func(t *testing.T, candidateShape, sourceShape, stemPick, extra uint8) {
		const savePath = "/data/tv"
		const root = "Harbor.Lights.S01.1080p.WEB-DL-NOGRP"
		bases := []string{"Harbor.Lights.S01E01.1080p.WEB-DL-NOGRP.mkv", root + ".mkv"}
		first := bases[int(stemPick)%len(bases)]
		names := []string{first}
		if candidateShape%3 == 2 {
			for i := range int(extra%3) + 1 {
				names = append(names, fmt.Sprintf("Harbor.Lights.S01E%02d.1080p.WEB-DL-NOGRP.mkv", i+2))
			}
		}

		candidate := make(qbt.TorrentFiles, 0, len(names))
		matched := qbt.Torrent{Name: root, SavePath: savePath}
		for i, name := range names {
			if candidateShape%3 != 0 {
				name = root + "/" + name
			}
			candidate = append(candidate, qbt.TorrentFile{Name: name, Size: int64(i+1) * 1000})
		}
		matched.ContentPath = path.Join(savePath, candidate[0].Name)
		if len(candidate) > 1 {
			matched.ContentPath = path.Join(savePath, root)
		}

		sourceNames := names
		if sourceShape%3 == 0 {
			sourceNames = names[:1]
		}
		source := make(qbt.TorrentFiles, 0, len(sourceNames))
		for i, name := range sourceNames {
			switch sourceShape % 3 {
			case 1:
				name = root + "/" + name
			case 2:
				name = "Harbor.Lights.S01.1080p.WEB-DL-OTHER/" + name
			}
			source = append(source, qbt.TorrentFile{Name: name, Size: int64(i+1) * 1000})
		}

		plan := buildCrossSeedAddPlan(matched, candidate, "exact", &rls.Release{}, &rls.Release{}, source)
		if plan.sourceRoot != "" && plan.candidateRoot != "" && plan.needsRootAlign {
			return
		}
		for i, file := range source {
			landing := addPlanLandingPath(plan, savePath, file.Name)
			stored := path.Join(savePath, candidate[i].Name)
			if path.Dir(landing) != path.Dir(stored) {
				t.Fatalf("source %q with layout %s and save path %q lands at %q, but the matched torrent stores it at %q", file.Name, plan.contentLayout, cmp.Or(plan.savePathOverride, savePath), landing, stored)
			}
		}
	})
}
