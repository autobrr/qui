// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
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

type placedTorrentFiles struct {
	savePath string
	files    qbt.TorrentFiles
}

type siblingTorrentRef struct {
	hash     string
	rawHash  string
	savePath string
}

func joinNormalizedPath(normSave, relPath string) string {
	rel := strings.TrimLeft(strings.ReplaceAll(relPath, `\`, "/"), "/")
	if normSave == "" {
		return normalizePathForComparison(rel)
	}
	if strings.HasSuffix(normSave, "/") {
		return normalizePathForComparison(normSave + rel)
	}
	return normalizePathForComparison(normSave + "/" + rel)
}

func isNormalizedPathWithin(child, parent string) bool {
	if child == "" || parent == "" || len(child) <= len(parent) {
		return false
	}
	if strings.HasSuffix(parent, "/") {
		return strings.HasPrefix(child, parent)
	}
	return strings.HasPrefix(child, parent+"/")
}

func normalizedPathsOverlap(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	return a == b || isNormalizedPathWithin(a, b) || isNormalizedPathWithin(b, a)
}

func anyNormalizedPathOverlaps(scope string, targets []string) bool {
	return slices.ContainsFunc(targets, func(target string) bool {
		return normalizedPathsOverlap(scope, target)
	})
}

func siblingScopeOverlaps(normSave, normContent string, pendingPaths []string) bool {
	if normContent != "" && (normSave == "" || normContent == normSave || isNormalizedPathWithin(normContent, normSave)) {
		return anyNormalizedPathOverlaps(normContent, pendingPaths)
	}
	return anyNormalizedPathOverlaps(normSave, pendingPaths) || anyNormalizedPathOverlaps(normContent, pendingPaths)
}

func normalizedParentDir(full string) string {
	parent, _, found := strings.CutLast(full, "/")
	if !found || parent == "" {
		if strings.HasPrefix(full, "/") && full != "/" {
			return "/"
		}
		return ""
	}
	if strings.HasPrefix(full, "//") && !strings.Contains(parent[2:], "/") {
		return ""
	}
	return parent
}

func normalizedPathAncestor(full string, seen map[string]struct{}) bool {
	for parent := normalizedParentDir(full); parent != ""; parent = normalizedParentDir(parent) {
		if _, exists := seen[parent]; exists {
			return true
		}
	}
	return false
}

func pendingCatalogPaths(plan *crossSeedAddPlan, savePath string) (pending, relPaths []string, err error) {
	alignment, err := catalogAlignment(plan, plan.sourceFiles)
	if err != nil {
		return nil, nil, err
	}
	paired := make([]bool, len(plan.sourceFiles))
	for _, pair := range plan.filePairs {
		paired[pair.sourceIndex] = true
	}
	renames := make(map[string]string, len(alignment.Files))
	for _, r := range alignment.Files {
		renames[r.OldPath] = r.NewPath
	}
	normSave := normalizePathForComparison(savePath)
	for i, file := range plan.sourceFiles {
		if paired[i] {
			continue
		}
		origPath := joinNormalizedPath(normSave, file.Name)
		effPath := file.Name
		if alignment.FolderFrom != "" {
			effPath = adjustPathForRootRename(effPath, alignment.FolderFrom, alignment.FolderTo)
		} else if renamed, ok := renames[effPath]; ok {
			effPath = renamed
		}
		alignedPath := joinNormalizedPath(normSave, effPath)
		pending = append(pending, alignedPath)
		if origPath != alignedPath {
			pending = append(pending, origPath)
		}
		relPaths = append(relPaths, effPath)
		if file.Name != effPath {
			relPaths = append(relPaths, file.Name)
		}
	}
	return pending, relPaths, nil
}

func hasPendingCatalogCollision(pendingPaths []string, existing ...placedTorrentFiles) bool {
	if len(pendingPaths) == 0 {
		return false
	}
	existingPaths := make(map[string]struct{})
	existingDirs := make(map[string]struct{})
	for _, group := range existing {
		normSave := normalizePathForComparison(group.savePath)
		for _, file := range group.files {
			full := joinNormalizedPath(normSave, file.Name)
			existingPaths[full] = struct{}{}
			for parent := normalizedParentDir(full); parent != ""; parent = normalizedParentDir(parent) {
				existingDirs[parent] = struct{}{}
			}
		}
	}
	for _, pending := range pendingPaths {
		if _, exists := existingPaths[pending]; exists {
			return true
		}
		if _, isDir := existingDirs[pending]; isDir {
			return true
		}
		if normalizedPathAncestor(pending, existingPaths) {
			return true
		}
	}
	return false
}

func (s *singleAdd) checkPendingCatalogCollision(ctx context.Context, instanceID int, matchedHash, savePath string, plan *crossSeedAddPlan) (bool, error) {
	pendingPaths, pendingRelPaths, err := pendingCatalogPaths(plan, savePath)
	if err != nil {
		return false, err
	}
	if len(pendingPaths) == 0 {
		return false, nil
	}
	existing := []placedTorrentFiles{{savePath: savePath, files: plan.files}}
	hasSavePath := normalizePathForComparison(savePath) != ""
	if hasSavePath {
		siblings, err := s.siblingSavePathFiles(ctx, instanceID, matchedHash, pendingPaths)
		if err != nil {
			return false, err
		}
		existing = append(existing, siblings...)
	}
	if hasPendingCatalogCollision(pendingPaths, existing...) {
		return true, nil
	}
	if !hasSavePath {
		return false, nil
	}
	return s.placement.pendingDiskCollision(ctx, instanceID, savePath, pendingRelPaths)
}

func (s *placement) pendingDiskCollision(ctx context.Context, instanceID int, savePath string, relPaths []string) (bool, error) {
	if s.backendPool == nil {
		return false, nil
	}
	backend, err := s.getBackendForInstance(ctx, instanceID, models.CapabilityRead)
	if errors.Is(err, fsops.ErrNotCapable) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	d := backend.Paths()
	baseDir := d.Clean(savePath)
	verifiedDirs := make(map[string]struct{})
	for _, rel := range relPaths {
		collision, err := pendingRelDiskCollision(ctx, backend, d, baseDir, rel, verifiedDirs)
		if err != nil || collision {
			return collision, err
		}
	}
	return false, nil
}

func pendingRelDiskCollision(ctx context.Context, backend fsops.Backend, d fsops.PathDialect, baseDir, rel string, verifiedDirs map[string]struct{}) (bool, error) {
	parts := strings.Split(strings.TrimLeft(rel, "/"), "/")
	cur := baseDir
	for _, part := range parts[:len(parts)-1] {
		cur = d.Join(cur, part)
		if _, ok := verifiedDirs[cur]; ok {
			continue
		}
		info, err := backend.Lstat(ctx, cur)
		if errors.Is(err, fs.ErrNotExist) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		if info.IsSymlink || !info.IsDir {
			return true, nil
		}
		verifiedDirs[cur] = struct{}{}
	}
	_, err := backend.Lstat(ctx, d.Join(cur, parts[len(parts)-1]))
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func (s *singleAdd) siblingSavePathFiles(ctx context.Context, instanceID int, matchedHash string, pendingPaths []string) ([]placedTorrentFiles, error) {
	readRefs := s.syncManager.GetTorrentRefs
	if fresh, ok := s.syncManager.(freshTorrentReader); ok {
		readRefs = fresh.GetTorrentRefsFresh
	}
	torrents, err := readRefs(ctx, instanceID, qbittorrent.TorrentRefFilter{})
	if err != nil {
		return nil, err
	}
	matched := parseHash(matchedHash)
	var siblings []siblingTorrentRef
	var hashes []string
	for _, t := range torrents {
		if t == nil || t.Hash == "" || matched.Is(t.Hash) {
			continue
		}
		normSave := normalizePathForComparison(t.SavePath)
		normContent := normalizePathForComparison(t.ContentPath)
		if normSave == "" && normContent == "" {
			return nil, fmt.Errorf("sibling torrent %s has no save or content path", t.Hash)
		}
		if !siblingScopeOverlaps(normSave, normContent, pendingPaths) {
			continue
		}
		if normSave == "" {
			return nil, fmt.Errorf("overlapping sibling torrent %s has no save path", t.Hash)
		}
		hashKey := t.Hash
		if parsed := parseHash(t.Hash); !parsed.IsZero() {
			hashKey = parsed.String()
		}
		siblings = append(siblings, siblingTorrentRef{hash: hashKey, rawHash: t.Hash, savePath: t.SavePath})
		hashes = append(hashes, hashKey)
	}
	if len(siblings) == 0 {
		return nil, nil
	}
	filesByHash, err := s.syncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh()})
	if err != nil {
		return nil, err
	}
	out := make([]placedTorrentFiles, 0, len(siblings))
	for _, sib := range siblings {
		files := filesByHash[sib.hash]
		if len(files) == 0 && sib.rawHash != sib.hash {
			files = filesByHash[sib.rawHash]
		}
		if len(files) == 0 {
			return nil, fmt.Errorf("missing file list for sibling torrent %s", sib.hash)
		}
		out = append(out, placedTorrentFiles{savePath: sib.savePath, files: files})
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
