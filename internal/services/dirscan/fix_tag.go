// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"path"
	"strings"

	"github.com/autobrr/qui/internal/services/crossseed"
)

func (s *Service) crossesFixTag(searchee *Searchee, searcheeMeta *SearcheeMetadata, parsed *ParsedTorrent, match *MatchResult) bool {
	searcheeRelease := searcheeMeta.Release
	if searcheeRelease == nil {
		searcheeRelease = s.parser.Parse(searchee.Name).Release
	}
	if crossseed.FixTagsOf(searcheeRelease) != crossseed.FixTagsOf(s.parser.Parse(parsed.Name).Release) {
		return true
	}
	for _, pair := range match.MatchedFiles {
		if pair.SearcheeFile == nil {
			continue
		}
		localName, remoteName := lastPathElement(pair.SearcheeFile.RelPath), path.Base(pair.TorrentFile.Path)
		if localName == remoteName {
			continue
		}
		if crossseed.FixTagsOf(s.parser.Parse(localName).Release) != crossseed.FixTagsOf(s.parser.Parse(remoteName).Release) {
			return true
		}
	}
	return false
}

func lastPathElement(p string) string {
	return p[strings.LastIndexAny(p, `/\`)+1:]
}
