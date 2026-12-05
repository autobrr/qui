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

	"github.com/autobrr/go-torrent/metainfo"

	"github.com/autobrr/qui/pkg/infohash"
)

type MatchKind string

const maxSearchResults = 20

const (
	MatchHash  MatchKind = "hash"
	MatchSize  MatchKind = "size"
	MatchAudio MatchKind = "audio"
)

type FindOptions struct {
	MaxAutoResumeBytes int64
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
	match, decided, searchErr := findByFilename(ctx, c, searchFiles, totalSize, opts.MaxAutoResumeBytes)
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

func findByFilename(ctx context.Context, c *Client, localFiles map[string]int64, totalSize, maxAutoResumeBytes int64) (match *Match, decided bool, err error) {
	var lookupErr error
	for _, fname := range selectSearchFilenames(localFiles, 5) {
		query := makeSearchQuery(fname)
		if query == "" {
			continue
		}
		results, err := c.SearchByFilename(ctx, query)
		if errors.Is(err, ErrAccessDenied) || IsRateLimited(err) {
			return nil, true, err
		}
		if err != nil {
			lookupErr = err
			continue
		}
		for _, r := range results {
			if totalSize > 0 && r.Size == totalSize && r.TorrentID > 0 {
				return &Match{Host: c.Host(), SourceFlag: c.SourceFlag(), TorrentID: r.TorrentID, GroupID: r.GroupID, Size: r.Size, Title: r.Title, Kind: MatchSize}, true, nil
			}
		}
		if len(results) <= maxSearchResults && IsAudioFile(fname) {
			audioMatch, audioErr := findByAudioTracks(ctx, c, localFiles, totalSize, results, maxAutoResumeBytes)
			if audioErr != nil {
				return nil, true, audioErr
			}
			if audioMatch != nil {
				return audioMatch, true, nil
			}
			return nil, true, lookupErr
		}
	}
	return nil, false, lookupErr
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
		name string
		size int64
	}

	entries := make([]fileEntry, 0, len(files))
	for name, size := range files {
		entries = append(entries, fileEntry{name: name, size: size})
	}

	slices.SortFunc(entries, func(a, b fileEntry) int {
		aMusic := IsAudioFile(a.name)
		bMusic := IsAudioFile(b.name)
		if aMusic != bMusic {
			if aMusic {
				return -1
			}
			return 1
		}
		if d := cmp.Compare(len(b.name), len(a.name)); d != 0 {
			return d
		}
		return cmp.Compare(a.name, b.name)
	})

	if maxCount <= 0 {
		maxCount = 5
	}

	result := make([]string, 0, maxCount)
	for i := 0; i < len(entries) && len(result) < maxCount; i++ {
		result = append(result, entries[i].name)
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
