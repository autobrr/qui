// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package gazellemusic

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/autobrr/go-torrent/metainfo"

	"github.com/autobrr/qui/pkg/infohash"
)

type MatchKind string

const maxSearchGroups = 20

const (
	MatchHash  MatchKind = "hash"
	MatchSize  MatchKind = "size"
	MatchAudio MatchKind = "audio"
)

type FindOptions struct {
	MaxAutoResumeBytes int64
	Trace              *FindTrace
}

type FindTrace struct {
	MissReason string
}

type Match struct {
	Host        string
	SourceFlag  string
	TorrentID   int64
	GroupID     int64
	Size        int64
	Title       string
	Kind        MatchKind
	TargetHash  infohash.Hash
	QueriedHash infohash.Hash
}

var ErrInconsistentIdentity = errors.New("hash lookup returned inconsistent target identity")

func FindMatch(ctx context.Context, c *Client, torrentBytes []byte, localFiles map[string]int64, totalSize int64, opts FindOptions) (*Match, error) {
	output := opts.Trace
	opts.Trace = &FindTrace{}
	match, err := findMatch(ctx, c, torrentBytes, localFiles, totalSize, opts)
	if output != nil {
		output.MissReason = ""
		if match == nil && err == nil {
			output.MissReason = cmp.Or(opts.Trace.MissReason, "no usable filename to search")
		}
	}
	return match, err
}

func findMatch(ctx context.Context, c *Client, torrentBytes []byte, localFiles map[string]int64, totalSize int64, opts FindOptions) (*Match, error) {
	var currentFlagHash, oldFlagHashes []infohash.Hash
	if hashes, err := c.TargetHashes(torrentBytes); err == nil && len(hashes) > 0 {
		currentFlagHash, oldFlagHashes = hashes[:1], hashes[1:]
	}
	if match, err := findByHash(ctx, c, currentFlagHash); match != nil || err != nil {
		return match, err
	}
	searchFiles := localFiles
	if files, err := torrentFileSizes(torrentBytes); err == nil {
		searchFiles = files
	}
	match, decided, searchErr := findByFilename(ctx, c, searchFiles, totalSize, opts)
	if decided {
		return match, searchErr
	}
	if match, err := findByHash(ctx, c, oldFlagHashes); match != nil || err != nil {
		return match, err
	}
	return nil, searchErr
}

func findByHash(ctx context.Context, c *Client, hashes []infohash.Hash) (*Match, error) {
	for _, targetHash := range hashes {
		res, err := c.SearchByHash(ctx, targetHash)
		if err != nil {
			return nil, err
		}
		if res == nil {
			continue
		}
		if res.InfoHash.IsZero() {
			res.InfoHash = targetHash
		}
		if !validIdentity(res.TorrentID, res.Size, res.InfoHash) || res.InfoHash != targetHash {
			return nil, ErrInconsistentIdentity
		}
		return &Match{Host: c.Host(), SourceFlag: c.SourceFlag(), TorrentID: res.TorrentID, GroupID: res.GroupID, Size: res.Size, Title: res.Title, Kind: MatchHash, TargetHash: res.InfoHash, QueriedHash: targetHash}, nil
	}
	return nil, nil
}

func findByFilename(ctx context.Context, c *Client, localFiles map[string]int64, totalSize int64, opts FindOptions) (match *Match, decided bool, err error) {
	hasAudio := hasAudioFile(localFiles)
	reserve := c.browseFollowUpReserve()
	var browsed bool
	var lookupErr error
	for _, fname := range selectSearchFilenames(localFiles, 5) {
		if errors.Is(ctx.Err(), context.Canceled) {
			return nil, true, ctx.Err()
		}
		if browsed && withinDeadlineReserve(ctx, reserve) {
			break
		}
		results, err := c.SearchByFilename(ctx, makeSearchQuery(fname))
		if err != nil {
			if isSlotDeadline(err) && browsed {
				break
			}
			if isFatalFilenameError(err) {
				return nil, true, err
			}
			lookupErr = err
			continue
		}
		browsed = true
		if match, decided, err := matchBrowseResults(ctx, c, fname, hasAudio, localFiles, totalSize, results, lookupErr, opts); decided {
			return match, true, err
		}
	}
	return nil, false, lookupErr
}

func hasAudioFile(files map[string]int64) bool {
	for name := range files {
		if IsAudioFile(name) {
			return true
		}
	}
	return false
}

func withinDeadlineReserve(ctx context.Context, reserve time.Duration) bool {
	deadline, ok := ctx.Deadline()
	return ok && time.Until(deadline) < reserve
}

func isFatalFilenameError(err error) bool {
	return errors.Is(err, ErrAccessDenied) || IsRateLimited(err) || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}

func matchBrowseResults(
	ctx context.Context,
	c *Client,
	fname string,
	hasAudio bool,
	localFiles map[string]int64,
	totalSize int64,
	results []TorrentSearchResult,
	lookupErr error,
	opts FindOptions,
) (*Match, bool, error) {
	for _, r := range results {
		if totalSize > 0 && r.Size == totalSize && r.TorrentID > 0 {
			return &Match{Host: c.Host(), SourceFlag: c.SourceFlag(), TorrentID: r.TorrentID, GroupID: r.GroupID, Size: r.Size, Title: r.Title, Kind: MatchSize}, true, nil
		}
	}
	if distinctGroupCount(results) > maxSearchGroups {
		opts.Trace.MissReason = "too many release groups to compare tracks"
		return nil, false, nil
	}
	if len(results) == 0 {
		opts.Trace.MissReason = cmp.Or(opts.Trace.MissReason, "filename search returned no results")
	} else {
		opts.Trace.MissReason = "no matching total size"
	}
	if IsAudioFile(fname) {
		audioMatch, audioErr := findByAudioTracks(ctx, c, localFiles, totalSize, results, opts)
		if audioErr != nil {
			return nil, true, audioErr
		}
		if audioMatch != nil {
			return audioMatch, true, nil
		}
		return nil, true, lookupErr
	}
	if !hasAudio {
		return nil, true, lookupErr
	}
	return nil, false, nil
}

func distinctGroupCount(results []TorrentSearchResult) int {
	groups := make(map[int64]struct{}, len(results))
	ungrouped := 0
	for _, r := range results {
		if r.GroupID > 0 {
			groups[r.GroupID] = struct{}{}
		} else {
			ungrouped++
		}
	}
	return len(groups) + ungrouped
}

func isSlotDeadline(err error) bool {
	return errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, ErrNoAnswer)
}

func torrentFileSizes(torrentBytes []byte) (map[string]int64, error) {
	mi, err := metainfo.Load(bytes.NewReader(torrentBytes))
	if err != nil {
		return nil, err
	}
	info, err := mi.UnmarshalInfo()
	if err != nil {
		return nil, err
	}
	files := make(map[string]int64)
	for _, f := range info.UpvertedFiles() {
		files[path.Join(append([]string{info.BestName()}, f.BestPath()...)...)] = f.Length
	}
	return files, nil
}

func validIdentity(id, size int64, hash infohash.Hash) bool {
	return id > 0 && size > 0 && !hash.IsZero() && !hash.IsV2()
}

func selectSearchFilenames(files map[string]int64, maxCount int) []string {
	type fileEntry struct {
		name     string
		queryKey string
		queryLen int
		audio    bool
	}

	entries := make([]fileEntry, 0, len(files))
	for name := range files {
		query := makeSearchQuery(name)
		if query == "" {
			continue
		}
		entries = append(entries, fileEntry{
			name:     name,
			queryKey: strings.ToLower(query),
			queryLen: utf8.RuneCountInString(query),
			audio:    IsAudioFile(name),
		})
	}

	slices.SortFunc(entries, func(a, b fileEntry) int {
		if a.audio != b.audio {
			if a.audio {
				return -1
			}
			return 1
		}
		if d := cmp.Compare(b.queryLen, a.queryLen); d != 0 {
			return d
		}
		return cmp.Compare(a.name, b.name)
	})

	if maxCount <= 0 {
		maxCount = 5
	}

	seen := make(map[string]struct{}, min(len(entries), maxCount))
	result := make([]string, 0, min(len(entries), maxCount))
	for _, entry := range entries {
		if _, dup := seen[entry.queryKey]; dup {
			continue
		}
		seen[entry.queryKey] = struct{}{}
		result = append(result, entry.name)
		if len(result) == maxCount {
			break
		}
	}
	return result
}

var (
	garbledChars   = regexp.MustCompile(`[^\p{L}\p{N}\s\-_.'()\[\]{}]`)
	multipleSpaces = regexp.MustCompile(`\s+`)
	zeroWidthChars = regexp.MustCompile("[\x00-\x1F\x7F\u200B-\u200D\uFEFF]")
)

var genericFilenames = map[string]bool{
	"cover":    true,
	"folder":   true,
	"front":    true,
	"back":     true,
	"cd":       true,
	"disc":     true,
	"disk":     true,
	"artwork":  true,
	"booklet":  true,
	"inlay":    true,
	"inside":   true,
	"outside":  true,
	"scan":     true,
	"scans":    true,
	"thumb":    true,
	"albumart": true,
}

func makeSearchQuery(filename string) string {
	name := path.Base(filename)
	ext := path.Ext(name)
	if ext != "" {
		name = strings.TrimSuffix(name, ext)
	}

	name = zeroWidthChars.ReplaceAllString(name, "")
	name = garbledChars.ReplaceAllString(name, " ")
	name = multipleSpaces.ReplaceAllString(name, " ")
	name = strings.TrimSpace(name)

	if genericFilenames[strings.ToLower(name)] {
		return ""
	}
	return name
}
