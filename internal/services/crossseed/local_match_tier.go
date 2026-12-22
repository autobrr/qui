// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"path"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/pkg/releases"
	"github.com/autobrr/qui/pkg/stringutils"
)

type sameDataFiles struct {
	paths     map[string]struct{}
	sizes     []int64
	filePaths []string
}

func newSameDataFiles(savePath string, files qbt.TorrentFiles, normalizer *stringutils.Normalizer[string, string], withFilePaths bool) sameDataFiles {
	var data sameDataFiles
	if savePath != "" && withFilePaths {
		data.filePaths = make([]string, len(files))
		for i, file := range files {
			data.filePaths[i] = normalizePathForComparisonInner(savePath + "/" + file.Name)
		}
	}
	content := contentFileIndexes(files, normalizer)
	if savePath != "" {
		data.paths = make(map[string]struct{}, len(content))
	}
	data.sizes = make([]int64, len(content))
	for j, i := range content {
		switch {
		case data.filePaths != nil:
			data.paths[data.filePaths[i]] = struct{}{}
		case savePath != "":
			data.paths[normalizePathForComparisonInner(savePath+"/"+files[i].Name)] = struct{}{}
		}
		data.sizes[j] = files[i].Size
	}
	slices.Sort(data.sizes)
	return data
}

func contentFiles(files qbt.TorrentFiles, normalizer *stringutils.Normalizer[string, string]) qbt.TorrentFiles {
	indexes := contentFileIndexes(files, normalizer)
	if len(indexes) == len(files) {
		return files
	}
	content := make(qbt.TorrentFiles, len(indexes))
	for j, i := range indexes {
		content[j] = files[i]
	}
	return content
}

func contentFileIndexes(files qbt.TorrentFiles, normalizer *stringutils.Normalizer[string, string]) []int {
	content := make([]int, 0, len(files))
	var extras []int
	var names []string
	for i := range files {
		name := normalizer.NormalizeUncached(files[i].Name)
		if slices.Contains(DefaultIgnoredExtensions, path.Ext(name)) {
			continue
		}
		if !releases.IsExtra(name) {
			content = append(content, i)
		} else if len(content) == 0 {
			extras = append(extras, i)
			names = append(names, name)
		}
	}
	if len(content) > 0 {
		return content
	}
	if len(extras) == 0 {
		return indexesOf(len(files))
	}

	var keywords []string
	for _, keyword := range releases.DefaultIgnoredPathKeywords {
		if slices.ContainsFunc(names, func(name string) bool { return !strings.Contains(name, keyword) }) {
			keywords = append(keywords, keyword)
		}
	}
	for i, index := range extras {
		if !slices.ContainsFunc(keywords, func(keyword string) bool { return strings.Contains(names[i], keyword) }) {
			content = append(content, index)
		}
	}
	if len(content) > 0 {
		return content
	}
	return extras
}

func (d sameDataFiles) sharesPath(other sameDataFiles) bool {
	for p := range other.paths {
		if _, ok := d.paths[p]; ok {
			return true
		}
	}
	return false
}

func localMatchTier(sameInstance bool, nameOrRelease string, source, candidate sameDataFiles, linked func() string) string {
	if sameInstance && source.sharesPath(candidate) {
		return matchTypeContentPath
	}
	if nameOrRelease == "" {
		return ""
	}
	if linked != nil {
		if tier := linked(); tier != "" {
			return tier
		}
	}
	if slices.Equal(source.sizes, candidate.sizes) {
		return nameOrRelease
	}
	return ""
}

var localMatchPolicy = matchPolicy{TitleRescue: true, SizeTolerancePercent: defaultSizeMismatchTolerancePercent, SkipSizeCheck: true}
