// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"path"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
)

type FixTags string

func FixTagsOf(releases ...*rls.Release) FixTags {
	var tags []string
	for _, release := range releases {
		if release == nil {
			continue
		}
		for _, value := range release.Other {
			for _, token := range variantTokens(normalizeVariant(value)) {
				if slices.Contains(nonPackVariantOverrides.other, token) {
					tags = append(tags, token)
				}
			}
		}
		if release.Version == "" {
			continue
		}
		if version := normalizeVariant(release.Version); version != "V1" {
			tags = append(tags, version)
		}
	}
	slices.Sort(tags)
	return FixTags(strings.Join(slices.Compact(tags), " "))
}

func (m matcher) filesCrossFixTag(incoming, local qbt.TorrentFiles) bool {
	localBySize := make(map[int64][]string, len(local))
	for _, file := range local {
		if file.Size > 0 {
			localBySize[file.Size] = append(localBySize[file.Size], path.Base(file.Name))
		}
	}
	for _, file := range incoming {
		names := localBySize[file.Size]
		incomingName := path.Base(file.Name)
		if len(names) == 0 || slices.Contains(names, incomingName) {
			continue
		}
		tags := FixTagsOf(m.parseFileRelease(incomingName))
		for _, name := range names {
			if FixTagsOf(m.parseFileRelease(name)) != tags {
				return true
			}
		}
	}
	return false
}
