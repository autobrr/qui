// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"path"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/linktree"
	"github.com/autobrr/qui/pkg/hardlinktree"
)

type catalogPairTier uint8

const (
	catalogPairPath catalogPairTier = iota
	catalogPairExact
	catalogPairBasename
	catalogPairNormalized
	catalogPairSize
)

type catalogFilePair struct {
	fileMatchInstruction
	candidateIndex int
	tier           catalogPairTier
}

type catalogPairKey struct {
	size int64
	name string
}

func catalogPairName(name, root string, tier catalogPairTier) string {
	switch tier {
	case catalogPairPath:
		return name
	case catalogPairExact:
		if root != "" {
			return strings.TrimPrefix(name, root+"/")
		}
		return name
	case catalogPairBasename:
		return strings.ToLower(path.Base(name))
	case catalogPairNormalized:
		return normalizeFileKey(name)
	case catalogPairSize:
		return strings.ToLower(path.Ext(name))
	}
	return ""
}

func catalogPairBuckets(files qbt.TorrentFiles, used []bool, root string, tier catalogPairTier) map[catalogPairKey][]int {
	buckets := make(map[catalogPairKey][]int)
	for i, file := range files {
		if !used[i] {
			key := catalogPairKey{file.Size, catalogPairName(file.Name, root, tier)}
			buckets[key] = append(buckets[key], i)
		}
	}
	return buckets
}

func completeCatalogPairing(incoming, existing qbt.TorrentFiles, incomingRoot, existingRoot string) ([]catalogFilePair, error) {
	_, incomingSize, err := fullFileSnapshot(incoming)
	if err != nil {
		return nil, err
	}
	_, existingSize, err := fullFileSnapshot(existing)
	if err != nil {
		return nil, err
	}
	if len(incoming) != len(existing) || incomingSize != existingSize {
		return nil, errors.New("full file counts or totals differ")
	}
	usedIncoming, usedExisting := make([]bool, len(incoming)), make([]bool, len(existing))
	pairs := make([]catalogFilePair, 0, len(incoming))
	for tier := catalogPairPath; tier <= catalogPairSize; tier++ {
		left := catalogPairBuckets(incoming, usedIncoming, incomingRoot, tier)
		right := catalogPairBuckets(existing, usedExisting, existingRoot, tier)
		for i, file := range incoming {
			if usedIncoming[i] {
				continue
			}
			key := catalogPairKey{file.Size, catalogPairName(file.Name, incomingRoot, tier)}
			li, ri := left[key], right[key]
			if len(li) != 1 || len(ri) != 1 {
				continue
			}
			j := ri[0]
			if !strings.EqualFold(path.Ext(file.Name), path.Ext(existing[j].Name)) {
				continue
			}
			pairs = append(pairs, catalogFilePair{sourceIndex: i, sourcePath: file.Name, candidatePath: existing[j].Name, candidateIndex: j, tier: tier})
			usedIncoming[i], usedExisting[j] = true, true
		}
	}
	if len(pairs) != len(incoming) {
		return nil, errors.New("file correspondence failed: missing or ambiguous individual-size partners")
	}
	return pairs, nil
}

func partialMusicCatalogPairing(incoming, existing qbt.TorrentFiles) ([]catalogFilePair, error) {
	if _, _, err := fullFileSnapshot(incoming); err != nil {
		return nil, err
	}
	if _, _, err := fullFileSnapshot(existing); err != nil {
		return nil, err
	}
	targetEntries := make([]gazellemusic.FileEntry, len(incoming))
	for i, f := range incoming {
		targetEntries[i] = gazellemusic.FileEntry{Path: f.Name, Size: f.Size}
	}
	localEntries := make([]gazellemusic.FileEntry, len(existing))
	for i, f := range existing {
		localEntries[i] = gazellemusic.FileEntry{Path: f.Name, Size: f.Size}
	}
	matched, err := gazellemusic.PairMusicFiles(targetEntries, localEntries)
	if err != nil {
		return nil, err
	}
	pairs := make([]catalogFilePair, 0, len(matched))
	for _, m := range matched {
		pairs = append(pairs, catalogFilePair{
			sourceIndex:    m.TargetIndex,
			sourcePath:     m.TargetPath,
			candidatePath:  m.LocalPath,
			candidateIndex: m.LocalIndex,
		})
	}
	return pairs, nil
}

func hasPendingCatalogCollision(plan *crossSeedAddPlan, extraFiles ...qbt.TorrentFiles) (bool, error) {
	alignment, err := catalogAlignment(plan, plan.sourceFiles)
	if err != nil {
		return false, err
	}
	paired := make([]bool, len(plan.sourceFiles))
	for _, pair := range plan.filePairs {
		paired[pair.sourceIndex] = true
	}
	renames := make(map[string]string, len(alignment.Files))
	for _, r := range alignment.Files {
		renames[r.OldPath] = r.NewPath
	}
	existingPaths := make(map[string]struct{}, len(plan.files))
	existingDirs := make(map[string]struct{}, len(plan.files))
	addExisting := func(files qbt.TorrentFiles) {
		for _, file := range files {
			lower := strings.ToLower(file.Name)
			existingPaths[lower] = struct{}{}
			for parent := path.Dir(lower); parent != "."; parent = path.Dir(parent) {
				existingDirs[parent] = struct{}{}
			}
		}
	}
	addExisting(plan.files)
	for _, files := range extraFiles {
		addExisting(files)
	}
	for i, file := range plan.sourceFiles {
		if paired[i] {
			continue
		}
		effPath := file.Name
		if alignment.FolderFrom != "" {
			effPath = adjustPathForRootRename(effPath, alignment.FolderFrom, alignment.FolderTo)
		} else if renamed, ok := renames[effPath]; ok {
			effPath = renamed
		}
		lower := strings.ToLower(effPath)
		if _, exists := existingPaths[lower]; exists {
			return true, nil
		}
		if _, isDir := existingDirs[lower]; isDir {
			return true, nil
		}
		if catalogFileAncestor(lower, existingPaths) {
			return true, nil
		}
	}
	return false, nil
}

func (s *Service) siblingSavePathFiles(ctx context.Context, instanceID int, matchedHash, savePath, targetRoot string) ([]qbt.TorrentFiles, error) {
	normSave := normalizePathForComparison(savePath)
	if normSave == "" {
		return nil, nil
	}
	torrents, err := s.syncManager.GetTorrentRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{})
	if err != nil {
		return nil, err
	}
	matched := parseHash(matchedHash)
	var hashes []string
	lowerRoot := strings.ToLower(targetRoot)
	for _, t := range torrents {
		if t == nil || t.Hash == "" || matched.Is(t.Hash) {
			continue
		}
		if t.SavePath != "" && normalizePathForComparison(t.SavePath) != normSave {
			continue
		}
		if lowerRoot != "" && t.ContentPath != "" {
			normContent := normalizePathForComparison(t.ContentPath)
			if normContent != normSave && !strings.HasPrefix(normContent, normSave+"/"+lowerRoot+"/") && normContent != normSave+"/"+lowerRoot {
				continue
			}
		}
		hashes = append(hashes, t.Hash)
	}
	if len(hashes) == 0 {
		return nil, nil
	}
	filesByHash, err := s.syncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh()})
	if err != nil {
		return nil, err
	}
	out := make([]qbt.TorrentFiles, 0, len(hashes))
	for _, h := range hashes {
		if files := filesByHash[h]; len(files) > 0 {
			out = append(out, files)
		}
	}
	return out, nil
}

func catalogPairedLinkedPaths(pairs []catalogFilePair) map[string]struct{} {
	linked := make(map[string]struct{}, len(pairs))
	for _, pair := range pairs {
		linked[pair.candidatePath] = struct{}{}
	}
	return linked
}

func catalogLinks(d fsops.PathDialect, pairs []catalogFilePair, existing []hardlinktree.ExistingFile) ([]linktree.Link, error) {
	links := make([]linktree.Link, 0, len(pairs))
	seen := make(map[string]struct{}, len(pairs))
	for _, pair := range pairs {
		if pair.candidateIndex < 0 || pair.candidateIndex >= len(existing) || existing[pair.candidateIndex].RelPath != pair.candidatePath {
			return nil, errors.New("validated link source changed")
		}
		if err := hardlinktree.ValidateRelativePath(d, pair.sourcePath); err != nil {
			return nil, err
		}
		key := d.Clean(d.FromSlash(pair.sourcePath))
		if d.Separator() == `\` {
			key = strings.ToLower(key)
		}
		if _, collision := seen[key]; collision {
			return nil, errors.New("validated target paths collide")
		}
		seen[key] = struct{}{}
		links = append(links, linktree.Link{TorrentPath: pair.sourcePath, SourcePath: existing[pair.candidateIndex].AbsPath})
	}
	for key := range seen {
		for parent := d.Dir(key); parent != d.Dir(parent); parent = d.Dir(parent) {
			if _, collision := seen[parent]; collision {
				return nil, errors.New("validated target file and directory paths collide")
			}
		}
	}
	return links, nil
}
