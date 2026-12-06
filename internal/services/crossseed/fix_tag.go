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

func (m matcher) pairCrossesFixTag(source, candidate namedRelease) bool {
	if FixTagsOf(source.release) != FixTagsOf(candidate.release) {
		return true
	}
	if source.rawName == "" || candidate.rawName == "" {
		return false
	}
	sourceName, candidateName := m.parseReleaseName(source.rawName), m.parseReleaseName(candidate.rawName)
	if sourceName == source.release && candidateName == candidate.release {
		return false
	}
	return FixTagsOf(sourceName) != FixTagsOf(candidateName)
}

type fixTagFile struct {
	size int64
	name string
}

func (m matcher) filesCrossFixTag(incoming, local qbt.TorrentFiles) bool {
	unpaired := make([]fixTagFile, 0, len(local))
	for _, file := range local {
		if file.Size > 0 {
			unpaired = append(unpaired, fixTagFile{size: file.Size, name: path.Base(file.Name)})
		}
	}
	var renamed []fixTagFile
	for _, file := range incoming {
		name := path.Base(file.Name)
		i := slices.IndexFunc(unpaired, func(l fixTagFile) bool { return l.size == file.Size && strings.EqualFold(l.name, name) })
		if i < 0 {
			renamed = append(renamed, fixTagFile{size: file.Size, name: name})
			continue
		}
		unpaired = slices.Delete(unpaired, i, i+1)
	}
	for _, file := range renamed {
		release := m.parseFileRelease(file.name)
		var sameSize []fixTagFile
		for _, l := range unpaired {
			if l.size == file.size {
				sameSize = append(sameSize, l)
			}
		}
		if release.Episode > 0 {
			if i := slices.IndexFunc(sameSize, func(l fixTagFile) bool {
				other := m.parseFileRelease(l.name)
				return other.Series == release.Series && other.Episode == release.Episode
			}); i >= 0 {
				sameSize = sameSize[i : i+1]
			}
		}
		tags := FixTagsOf(release)
		for _, l := range sameSize {
			if FixTagsOf(m.parseFileRelease(l.name)) != tags {
				return true
			}
		}
	}
	return false
}
