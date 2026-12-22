// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"cmp"
	"context"
	"errors"
	"html"
	"math"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"github.com/autobrr/qui/pkg/stringutils"
)

const maxPartialDetailCalls = 2

var canonicalAudioExtensions = map[string]bool{
	".flac": true,
	".mp3":  true,
	".m4a":  true,
	".m4b":  true,
	".aac":  true,
	".ac3":  true,
	".dts":  true,
	".ogg":  true,
	".opus": true,
	".wav":  true,
	".aiff": true,
	".dsf":  true,
	".dff":  true,
	".dsd":  true,
	".wma":  true,
	".ape":  true,
	".alac": true,
	".wv":   true,
	".mka":  true,
	".tta":  true,
	".aob":  true,
}

var disallowedVideoExtensions = map[string]bool{
	".mkv":  true,
	".mp4":  true,
	".avi":  true,
	".ts":   true,
	".m2ts": true,
	".wmv":  true,
	".flv":  true,
	".mov":  true,
	".vob":  true,
	".mpg":  true,
	".mpeg": true,
	".webm": true,
	".m4v":  true,
	".iso":  true,
}

var (
	rarVolumePattern   = regexp.MustCompile(`(?i)\.[r-z][0-9]{2}$`)
	leadingTrackPrefix = regexp.MustCompile(`^\d+(?:[-.]\d+)?[\s._-]+`)
)

var trackerFormatExtensions = map[string]map[string]bool{
	"FLAC":       {".flac": true},
	"MP3":        {".mp3": true},
	"AAC":        {".aac": true, ".m4a": true, ".m4b": true},
	"ALAC":       {".alac": true, ".m4a": true},
	"AC3":        {".ac3": true},
	"DTS":        {".dts": true},
	"OGG":        {".ogg": true},
	"OGG VORBIS": {".ogg": true},
	"OPUS":       {".opus": true},
	"WAV":        {".wav": true},
	"AIFF":       {".aiff": true},
	"DSD":        {".dsd": true, ".dsf": true, ".dff": true},
	"DSF":        {".dsd": true, ".dsf": true, ".dff": true},
	"DFF":        {".dsd": true, ".dsf": true, ".dff": true},
	"WMA":        {".wma": true},
	"APE":        {".ape": true},
	"WV":         {".wv": true},
	"WAVPACK":    {".wv": true},
	"MKA":        {".mka": true},
	"TTA":        {".tta": true},
	"AOB":        {".aob": true},
}

func IsAudioExtension(ext string) bool {
	return canonicalAudioExtensions[strings.ToLower(ext)]
}

func IsAudioFile(name string) bool {
	return IsAudioExtension(path.Ext(name))
}

func IsArchiveFilename(nameLower string) bool {
	if rarVolumePattern.MatchString(nameLower) {
		return true
	}
	for _, suffix := range []string{".tar.gz", ".tar.xz", ".tar.bz2", ".tar"} {
		if strings.HasSuffix(nameLower, suffix) {
			return true
		}
	}
	switch path.Ext(nameLower) {
	case ".rar", ".zip", ".7z", ".tgz", ".tbz2", ".txz":
		return true
	}
	return false
}

func IsDisallowedSidecar(name string) bool {
	lower := strings.ToLower(name)
	return disallowedVideoExtensions[path.Ext(lower)] || IsArchiveFilename(lower)
}

type FileEntry struct {
	Path string
	Size int64
}

type FilePair struct {
	TargetIndex int
	LocalIndex  int
	TargetPath  string
	LocalPath   string
}

func ParseFileList(filePath, fileList string, declaredSize int64) ([]FileEntry, error) {
	if fileList == "" || declaredSize <= 0 {
		return nil, errors.New("empty file list or nonpositive declared size")
	}
	root := html.UnescapeString(filePath)
	if root != "" && !isSafeRootFolder(root) {
		return nil, errors.New("unsafe torrent root folder")
	}
	var entries []FileEntry
	seen := make(map[string]struct{})
	var sum int64
	for seg := range strings.SplitSeq(fileList, "|||") {
		entry, err := parseFileListEntry(seg, root)
		if err != nil {
			return nil, err
		}
		if entry.Size > math.MaxInt64-sum {
			return nil, errors.New("file list size overflow")
		}
		if _, dup := seen[entry.Path]; dup {
			return nil, errors.New("duplicate path in file list")
		}
		seen[entry.Path] = struct{}{}
		sum += entry.Size
		entries = append(entries, entry)
	}
	if hasAncestorCollision(seen) {
		return nil, errors.New("ancestor path collision in file list")
	}
	if sum != declaredSize {
		return nil, errors.New("file list size sum mismatch")
	}
	return entries, nil
}

func isSafeRootFolder(root string) bool {
	return !strings.ContainsAny(root, `/\`) && !strings.ContainsRune(root, 0) && root != "." && root != ".." && !isWindowsPathPrefix(root)
}

func parseFileListEntry(seg, root string) (FileEntry, error) {
	rawPath, sizeWithSuffix, found := strings.CutLast(seg, "{{{")
	if !found || rawPath == "" {
		return FileEntry{}, errors.New("malformed file list entry")
	}
	sizeStr, ok := strings.CutSuffix(sizeWithSuffix, "}}}")
	if !ok {
		return FileEntry{}, errors.New("malformed file list entry")
	}
	size, err := strconv.ParseInt(sizeStr, 10, 64)
	if err != nil || size < 0 || strconv.FormatInt(size, 10) != sizeStr {
		return FileEntry{}, errors.New("invalid file size in file list")
	}
	relPath := html.UnescapeString(rawPath)
	fullPath := relPath
	if root != "" {
		fullPath = root + "/" + relPath
	}
	if !isSafeRelativePath(relPath) || !isSafeRelativePath(fullPath) {
		return FileEntry{}, errors.New("unsafe file path in file list")
	}
	return FileEntry{Path: fullPath, Size: size}, nil
}

func hasAncestorCollision(seen map[string]struct{}) bool {
	for p := range seen {
		for parent := path.Dir(p); parent != "."; parent = path.Dir(parent) {
			if _, collision := seen[parent]; collision {
				return true
			}
		}
	}
	return false
}

func PairMusicFiles(target, local []FileEntry) ([]FilePair, error) {
	if len(target) == 0 || len(local) == 0 {
		return nil, errors.New("empty file list")
	}
	targetAudio, targetSidecars, err := splitAudioAndSidecars(target)
	if err != nil {
		return nil, err
	}
	localAudio, localSidecars, err := splitAudioAndSidecars(local)
	if err != nil {
		return nil, err
	}
	if len(targetAudio) == 0 || len(targetAudio) != len(localAudio) {
		return nil, errors.New("audio track count mismatch")
	}
	targetRoot := detectEntriesRoot(target)
	localRoot := detectEntriesRoot(local)
	audioPairs := pairIndexSubset(target, local, targetAudio, localAudio, targetRoot, localRoot)
	if len(audioPairs) != len(targetAudio) {
		return nil, errors.New("audio track 1:1 correspondence failed")
	}
	sidecarPairs := pairIndexSubset(target, local, targetSidecars, localSidecars, targetRoot, localRoot)
	pairs := make([]FilePair, 0, len(audioPairs)+len(sidecarPairs))
	pairs = append(pairs, audioPairs...)
	pairs = append(pairs, sidecarPairs...)
	slices.SortFunc(pairs, func(a, b FilePair) int { return cmp.Compare(a.TargetIndex, b.TargetIndex) })
	return pairs, nil
}

func splitAudioAndSidecars(entries []FileEntry) (audio, sidecars []int, err error) {
	for i, e := range entries {
		if IsDisallowedSidecar(e.Path) {
			return nil, nil, errors.New("disallowed video or archive file")
		}
		if IsAudioFile(e.Path) {
			if e.Size <= 0 {
				return nil, nil, errors.New("nonpositive audio file size")
			}
			audio = append(audio, i)
			continue
		}
		sidecars = append(sidecars, i)
	}
	return audio, sidecars, nil
}

type musicPairTier uint8

const (
	musicPairFullPath musicPairTier = iota
	musicPairRelPath
	musicPairLowerRelPath
	musicPairNormalizedRelPath
	musicPairLowerBase
	musicPairNormalized
	musicPairNormalizedNoTrack
	musicPairExtOnly
)

type musicPairKey struct {
	size int64
	name string
}

func pairIndexSubset(target, local []FileEntry, targetIdx, localIdx []int, targetRoot, localRoot string) []FilePair {
	if len(targetIdx) == 0 || len(localIdx) == 0 {
		return nil
	}
	usedTarget := make([]bool, len(targetIdx))
	usedLocal := make([]bool, len(localIdx))
	pairs := make([]FilePair, 0, min(len(targetIdx), len(localIdx)))
	for tier := musicPairFullPath; tier <= musicPairExtOnly; tier++ {
		left := make(map[musicPairKey][]int)
		for pos, idx := range targetIdx {
			if usedTarget[pos] {
				continue
			}
			k := musicPairKey{target[idx].Size, musicPairKeyName(target[idx].Path, targetRoot, tier)}
			left[k] = append(left[k], pos)
		}
		right := make(map[musicPairKey][]int)
		for pos, idx := range localIdx {
			if usedLocal[pos] {
				continue
			}
			k := musicPairKey{local[idx].Size, musicPairKeyName(local[idx].Path, localRoot, tier)}
			right[k] = append(right[k], pos)
		}
		for pos, idx := range targetIdx {
			if usedTarget[pos] {
				continue
			}
			k := musicPairKey{target[idx].Size, musicPairKeyName(target[idx].Path, targetRoot, tier)}
			li, ri := left[k], right[k]
			if len(li) != 1 || len(ri) != 1 {
				continue
			}
			lPos := ri[0]
			lIdx := localIdx[lPos]
			if !strings.EqualFold(path.Ext(target[idx].Path), path.Ext(local[lIdx].Path)) {
				continue
			}
			pairs = append(pairs, FilePair{
				TargetIndex: idx,
				LocalIndex:  lIdx,
				TargetPath:  target[idx].Path,
				LocalPath:   local[lIdx].Path,
			})
			usedTarget[pos] = true
			usedLocal[lPos] = true
		}
	}
	return pairs
}

func musicPairKeyName(name, root string, tier musicPairTier) string {
	rel := name
	if root != "" {
		rel = strings.TrimPrefix(name, root+"/")
	}
	switch tier {
	case musicPairFullPath:
		return name
	case musicPairRelPath:
		return rel
	case musicPairLowerRelPath:
		return strings.ToLower(rel)
	case musicPairNormalizedRelPath:
		return normalizeMusicRelPath(rel)
	case musicPairLowerBase:
		return strings.ToLower(path.Base(name))
	case musicPairNormalized:
		return normalizeMusicBasename(path.Base(name), false)
	case musicPairNormalizedNoTrack:
		return normalizeMusicBasename(path.Base(name), true)
	case musicPairExtOnly:
		return strings.ToLower(path.Ext(name))
	}
	return ""
}

func normalizeMusicRelPath(rel string) string {
	parts := strings.Split(rel, "/")
	for i := range len(parts) - 1 {
		parts[i] = normalizeMusicAlnum(strings.ToLower(stringutils.NormalizeUnicode(parts[i])))
	}
	parts[len(parts)-1] = normalizeMusicBasename(parts[len(parts)-1], false)
	return strings.Join(parts, "/")
}

func normalizeMusicAlnum(s string) string {
	var b strings.Builder
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func normalizeMusicBasename(base string, stripTrackPrefix bool) string {
	ext := ""
	if before, after, ok := strings.CutLast(base, "."); ok && after != "" {
		ext = strings.ToLower(after)
		base = before
	}
	orig := strings.ToLower(stringutils.NormalizeUnicode(base))
	candidate := orig
	if stripTrackPrefix {
		if stripped := leadingTrackPrefix.ReplaceAllString(orig, ""); stripped != "" {
			candidate = stripped
		}
	}
	stem := normalizeMusicAlnum(candidate)
	if stem == "" && candidate != orig {
		stem = normalizeMusicAlnum(orig)
	}
	if ext != "" {
		return stem + "." + ext
	}
	return stem
}

func detectEntriesRoot(entries []FileEntry) string {
	root := ""
	for _, e := range entries {
		first, _, ok := strings.Cut(e.Path, "/")
		if !ok || first == "" {
			return ""
		}
		if root == "" {
			root = first
			continue
		}
		if first != root {
			return ""
		}
	}
	return root
}

func isSafeRelativePath(name string) bool {
	if name == "" || strings.Contains(name, `\`) || strings.ContainsRune(name, 0) || path.IsAbs(name) || isWindowsPathPrefix(name) {
		return false
	}
	for part := range strings.SplitSeq(name, "/") {
		if part == ".." {
			return false
		}
	}
	cleaned := path.Clean(name)
	return cleaned != "." && cleaned == name && !path.IsAbs(cleaned) && !isWindowsPathPrefix(cleaned)
}

func isWindowsPathPrefix(p string) bool {
	if strings.HasPrefix(p, `\\`) || strings.HasPrefix(p, "//") {
		return true
	}
	if len(p) < 2 {
		return false
	}
	c := p[0]
	return ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')) && p[1] == ':'
}

func formatCompatible(format string, localAudioExts map[string]bool) bool {
	normalized := strings.ToUpper(strings.TrimSpace(format))
	if normalized == "" {
		return true
	}
	allowed, known := trackerFormatExtensions[normalized]
	if !known {
		return true
	}
	for ext := range localAudioExts {
		if !allowed[ext] {
			return false
		}
	}
	return true
}

func findByAudioTracks(
	ctx context.Context,
	c *Client,
	localFiles map[string]int64,
	totalSize int64,
	results []TorrentSearchResult,
	opts FindOptions,
) (*Match, error) {
	if len(results) == 0 {
		return nil, nil
	}
	if totalSize <= 0 {
		opts.Trace.MissReason = "unknown local size"
		return nil, nil
	}
	localEntries, localAudioExts, localAudioBytes, ok := summarizeLocalAudio(localFiles)
	if !ok {
		opts.Trace.MissReason = "local files cannot be compared as audio"
		return nil, nil
	}
	maxSize := partialAudioMaxSize(localAudioBytes, opts.MaxAutoResumeBytes)
	candidates := selectAudioCandidates(results, localAudioBytes, maxSize, totalSize, len(localEntries), localAudioExts)

	if len(candidates) == 0 {
		opts.Trace.MissReason = "no result within the audio size and format limits"
		return nil, nil
	}
	var rejected []string
	for _, cand := range candidates {
		detail, err := c.GetTorrentDetails(ctx, cand.TorrentID)
		if errors.Is(err, ErrInvalidFileList) {
			rejected = append(rejected, "invalid file list")
			continue
		}
		if err != nil {
			return nil, err
		}
		if detail == nil || detail.TorrentID != cand.TorrentID {
			rejected = append(rejected, "missing or inconsistent torrent details")
			continue
		}
		if detail.Size < localAudioBytes || detail.Size > maxSize {
			rejected = append(rejected, "audio size outside allowed range")
			continue
		}
		if !formatCompatible(detail.Format, localAudioExts) {
			rejected = append(rejected, "audio format mismatch")
			continue
		}
		if _, err := PairMusicFiles(detail.Files, localEntries); err != nil {
			rejected = append(rejected, err.Error())
			continue
		}
		return &Match{
			Host:       c.Host(),
			SourceFlag: c.SourceFlag(),
			TorrentID:  detail.TorrentID,
			GroupID:    cmp.Or(detail.GroupID, cand.GroupID),
			Size:       detail.Size,
			Title:      cmp.Or(cand.Title, detail.Title),
			Kind:       MatchAudio,
		}, nil
	}
	opts.Trace.MissReason = strings.Join(slices.Compact(rejected), ", ")
	return nil, nil
}

func summarizeLocalAudio(localFiles map[string]int64) ([]FileEntry, map[string]bool, int64, bool) {
	entries := make([]FileEntry, 0, len(localFiles))
	audioExts := make(map[string]bool)
	var audioBytes int64
	for name, size := range localFiles {
		if !isSafeRelativePath(name) || size < 0 || IsDisallowedSidecar(name) {
			return nil, nil, 0, false
		}
		if IsAudioFile(name) {
			if size <= 0 || size > math.MaxInt64-audioBytes {
				return nil, nil, 0, false
			}
			audioBytes += size
			audioExts[strings.ToLower(path.Ext(name))] = true
		}
		entries = append(entries, FileEntry{Path: name, Size: size})
	}
	if audioBytes <= 0 {
		return nil, nil, 0, false
	}
	slices.SortFunc(entries, func(a, b FileEntry) int { return cmp.Compare(a.Path, b.Path) })
	return entries, audioExts, audioBytes, true
}

func partialAudioMaxSize(localAudioBytes, maxAutoResumeBytes int64) int64 {
	slack := max(localAudioBytes/20, max(maxAutoResumeBytes, 0))
	if slack > math.MaxInt64-localAudioBytes {
		return math.MaxInt64
	}
	return localAudioBytes + slack
}

func selectAudioCandidates(results []TorrentSearchResult, localAudioBytes, maxSize, totalSize int64, localFileCount int, localAudioExts map[string]bool) []TorrentSearchResult {
	candidates := make([]TorrentSearchResult, 0, len(results))
	seenIDs := make(map[int64]struct{}, len(results))
	for _, r := range results {
		if r.TorrentID <= 0 || r.Size < localAudioBytes || r.Size > maxSize || !formatCompatible(r.Format, localAudioExts) {
			continue
		}
		if _, dup := seenIDs[r.TorrentID]; dup {
			continue
		}
		seenIDs[r.TorrentID] = struct{}{}
		candidates = append(candidates, r)
	}
	slices.SortStableFunc(candidates, func(a, b TorrentSearchResult) int {
		if d := cmp.Compare(absDiff64(a.Size, totalSize), absDiff64(b.Size, totalSize)); d != 0 {
			return d
		}
		return cmp.Compare(absDiffInt(a.FileCount, localFileCount), absDiffInt(b.FileCount, localFileCount))
	})
	if len(candidates) > maxPartialDetailCalls {
		return candidates[:maxPartialDetailCalls]
	}
	return candidates
}

func absDiff64(a, b int64) uint64 {
	if a >= b {
		return uint64(a - b)
	}
	return uint64(b - a)
}

func absDiffInt(a, b int) int {
	if a >= b {
		return a - b
	}
	return b - a
}
