// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/bmatcuk/doublestar/v4"
	"golang.org/x/text/unicode/norm"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	creatorReuseTimeout     = 5 * time.Second
	creatorReusePeerTimeout = 2 * time.Second
	creatorReuseConcurrency = 4
	maxCreatorTorrentSize   = 32 << 20
	creatorCompletionSlack  = time.Minute
)

var creatorAliasSlots = make(chan struct{}, creatorReuseConcurrency)
var creatorSidecarSlot = make(chan struct{}, 1)

func newCreatorExportClient(cfg qbt.Config, shared *http.Client) *qbt.Client {
	client := qbt.NewClient(cfg)
	bounded := client.GetHTTPClient()
	*bounded = *shared
	bounded.Transport = creatorExportTransport{bounded.Transport}
	return client
}

type creatorExportTransport struct{ http.RoundTripper }

func (t creatorExportTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := t.RoundTripper.RoundTrip(req)
	if err == nil {
		resp.Body = struct {
			io.Reader
			io.Closer
		}{io.LimitReader(resp.Body, maxCreatorTorrentSize+1), resp.Body}
	}
	return resp, err
}

func (t creatorExportTransport) CloseIdleConnections() {
	if transport, ok := t.RoundTripper.(interface{ CloseIdleConnections() }); ok {
		transport.CloseIdleConnections()
	}
}

type creatorContent struct {
	root     os.FileInfo
	files    []creatorFile
	canReuse bool
	latest   time.Time
}

type creatorFile struct {
	path string
	info os.FileInfo
}

func readCreatorContent(ctx context.Context, p CreatorParams) (creatorContent, error) {
	path := p.SourcePath
	root, err := os.Lstat(path)
	if err != nil {
		return creatorContent{}, err
	}
	mode := root.Mode()
	if mode&(os.ModeSymlink|os.ModeIrregular) != 0 {
		root, err = os.Stat(path)
		if err != nil {
			return creatorContent{}, err
		}
		if root.Mode().IsRegular() && mode&os.ModeSymlink != 0 {
			if _, err := readCreatorSymlink(p, path, filepath.Base(path)); err != nil {
				return creatorContent{}, err
			}
		}
	}
	content := creatorContent{root: root, canReuse: norm.NFC.IsNormalString(path), latest: root.ModTime()}
	if !root.IsDir() {
		if !root.Mode().IsRegular() {
			return creatorContent{}, errors.New("source is not a regular file")
		}
		content.files = []creatorFile{{info: root}}
		return content, nil
	}
	dir, err := filepath.EvalSymlinks(path)
	if err != nil {
		return creatorContent{}, err
	}
	err = filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		rel, err := filepath.Rel(dir, path)
		if err != nil || rel == "." {
			return err
		}
		info, err := content.readEntry(p, path, rel, entry)
		if err != nil || info == nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("source path %q is not a regular file", path)
		}
		if !norm.NFC.IsNormalString(rel) {
			content.canReuse = false
		}
		content.files = append(content.files, creatorFile{path: rel, info: info})
		if info.ModTime().After(content.latest) {
			content.latest = info.ModTime()
		}
		return nil
	})
	slices.SortFunc(content.files, func(a, b creatorFile) int { return strings.Compare(a.path, b.path) })
	return content, err
}

func (c *creatorContent) readEntry(p CreatorParams, path, rel string, entry fs.DirEntry) (os.FileInfo, error) {
	if entry.Type()&os.ModeSymlink != 0 {
		c.canReuse = false
		return readCreatorSymlink(p, path, rel)
	}
	if creatorIgnoresEntry(p, rel, entry.IsDir()) {
		c.canReuse = false
		if entry.IsDir() {
			return nil, filepath.SkipDir
		}
		return nil, nil
	}
	if entry.IsDir() {
		return nil, nil
	}
	return entry.Info()
}

func readCreatorSymlink(p CreatorParams, path, rel string) (os.FileInfo, error) {
	target, err := os.Readlink(path)
	if err != nil {
		return nil, err
	}
	if !filepath.IsAbs(target) {
		target = filepath.Join(filepath.Dir(path), target)
	}
	target = filepath.Clean(target)
	info, _ := os.Stat(target)
	if info != nil && info.IsDir() &&
		(creatorIgnoresEntry(p, rel, true) || creatorIgnoredDirectory(path) || creatorIgnoredDirectory(target)) {
		return nil, fmt.Errorf("cannot exclude directory symlink %q: remove the link or choose a different source", rel)
	}
	if creatorIgnoresEntry(p, rel, false) {
		return nil, nil
	}
	selected, _ := os.Stat(path)
	if info != nil && !info.IsDir() || selected != nil && !selected.IsDir() {
		if selected == nil || info == nil || !os.SameFile(selected, info) {
			return nil, fmt.Errorf("symlink %q resolves to a different file when its target path is cleaned: use a direct target", rel)
		}
		return selected, nil
	}
	return nil, nil
}

func creatorIgnoredDirectory(path string) bool {
	return slices.Contains(strings.FieldsFunc(strings.ToLower(path), func(r rune) bool { return r == '/' || r == '\\' }), "@eadir")
}

func creatorIgnoresEntry(p CreatorParams, rel string, isDir bool) bool {
	path := strings.ToLower(filepath.ToSlash(rel))
	if isDir && filepath.Base(path) == "@eadir" || !isDir && creatorIgnoredFile(path) {
		return true
	}
	if len(p.IncludePatterns) > 0 {
		return !isDir && !slices.ContainsFunc(p.IncludePatterns, func(pattern string) bool {
			return creatorMatchesPattern(pattern, path, false)
		})
	}
	return slices.ContainsFunc(p.ExcludePatterns, func(pattern string) bool {
		return creatorMatchesPattern(pattern, path, isDir)
	})
}

func creatorMatchesPattern(pattern, path string, isDir bool) bool {
	pattern = strings.ToLower(strings.ReplaceAll(strings.TrimSpace(pattern), `\`, "/"))
	if pattern == "" {
		return false
	}
	if !strings.Contains(pattern, "/") && !strings.HasPrefix(pattern, "**") {
		pattern = "**/" + pattern
	}
	return doublestar.MatchUnvalidated(pattern, path) || isDir && doublestar.MatchUnvalidated(pattern, path+"/")
}

func creatorIgnoredFile(name string) bool {
	for _, suffix := range []string{".torrent", ".ds_store", "thumbs.db", "desktop.ini", "zone.identifier"} {
		if strings.HasSuffix(name, suffix) {
			return true
		}
	}
	return false
}

func (c creatorContent) sameFiles(other creatorContent) bool {
	return os.SameFile(c.root, other.root) && slices.EqualFunc(c.files, other.files, func(a, b creatorFile) bool {
		return a.path == b.path && a.info.Size() == b.info.Size() && a.info.ModTime().Equal(b.info.ModTime()) &&
			os.SameFile(a.info, b.info)
	})
}

func (c creatorContent) size() int64 {
	var totalSize int64
	for _, f := range c.files {
		size := f.info.Size()
		if size < 0 || size > math.MaxInt64-totalSize {
			return 0
		}
		totalSize += size
	}
	return totalSize
}

func (sm *SyncManager) creatorReuse(ctx context.Context, instanceID int, allowInstance func(int) bool, p CreatorParams, content creatorContent) map[uint]metainfo.Info {
	if p.ForceNewHash || !content.canReuse || len(p.IncludePatterns) > 0 || len(p.ExcludePatterns) > 0 ||
		!norm.NFC.IsNormalString(p.Name) || ctx.Err() != nil {
		return nil
	}
	totalSize := content.size()
	if totalSize == 0 {
		return nil
	}
	reusable := make(map[uint]metainfo.Info)
	conflicts := make(map[uint]bool)
	sourcePath := filepath.Clean(p.SourcePath)
	sourceName := filepath.Base(sourcePath)
	addInfo := func(info metainfo.Info) {
		exp := *creatorExponent(int(info.PieceLength))
		if conflicts[exp] {
			return
		}
		if existing, found := reusable[exp]; found && !bytes.Equal(existing.Pieces, info.Pieces) {
			delete(reusable, exp)
			conflicts[exp] = true
		} else {
			reusable[exp] = info
		}
	}
	lookupCtx, cancel := context.WithTimeout(ctx, creatorReuseTimeout)
	defer cancel()
	sidecar := startCreatorSidecarLookup(lookupCtx, sourcePath+".torrent", content.latest)
	var wg sync.WaitGroup

	eligible := sm.creatorReusePeers(lookupCtx, instanceID, allowInstance)
	results := make([][]metainfo.Info, len(eligible))
	sem := make(chan struct{}, min(len(eligible), creatorReuseConcurrency))
acquire:
	for i, id := range eligible {
		select {
		case <-lookupCtx.Done():
			break acquire
		case sem <- struct{}{}:
		}
		if lookupCtx.Err() != nil {
			<-sem
			break
		}
		wg.Go(func() {
			defer func() { <-sem }()
			peerCtx := lookupCtx
			if len(eligible) > 1 {
				var peerCancel context.CancelFunc
				peerCtx, peerCancel = context.WithTimeout(lookupCtx, creatorReusePeerTimeout)
				defer peerCancel()
			}
			results[i] = sm.creatorReuseFromInstance(peerCtx, id, sourcePath, sourceName, p.Name, totalSize, content)
		})
	}
	wg.Wait()
	var mi *metainfo.MetaInfo
	select {
	case mi = <-sidecar:
	case <-lookupCtx.Done():
		select {
		case mi = <-sidecar:
		default:
		}
	}
	if ctx.Err() != nil {
		return nil
	}
	if mi != nil {
		if info, err := mi.UnmarshalInfo(); err == nil && content.matchesTorrent(sourceName, p.Name, false, info) {
			addInfo(info)
		}
	}
	for _, infos := range results {
		for _, info := range infos {
			addInfo(info)
		}
	}
	return reusable
}

func (sm *SyncManager) creatorReusePeers(ctx context.Context, instanceID int, allowInstance func(int) bool) []int {
	instances, err := sm.clientPool.instanceStore.List(ctx)
	if err != nil {
		return nil
	}
	eligible := make([]int, 0, len(instances))
	for _, inst := range instances {
		if !inst.IsActive || !inst.HasLocalFilesystemAccess || (allowInstance == nil && inst.ID != instanceID) ||
			(allowInstance != nil && !allowInstance(inst.ID)) {
			continue
		}
		if inst.ID == instanceID {
			eligible = slices.Insert(eligible, 0, inst.ID)
		} else {
			eligible = append(eligible, inst.ID)
		}
	}
	return eligible
}

func (sm *SyncManager) creatorReuseFromInstance(
	ctx context.Context,
	instanceID int,
	sourcePath, sourceName, overrideName string,
	totalSize int64,
	content creatorContent,
) []metainfo.Info {
	torrents, err := sm.GetTorrentRefsFresh(ctx, instanceID, TorrentRefFilter{})
	if err != nil {
		return nil
	}
	client, err := sm.clientPool.GetClient(ctx, instanceID)
	if err != nil {
		return nil
	}
	var found []metainfo.Info
	for _, torrent := range torrents {
		if ctx.Err() != nil {
			break
		}
		sameSource, ok := sm.torrentCreator.candidateTorrent(ctx, torrent, sourcePath, sourceName, overrideName, totalSize, content)
		if !ok {
			continue
		}
		expectedHash, err := infohash.Parse(cmp.Or(torrent.InfohashV1, torrent.Hash))
		if err != nil {
			continue
		}
		data, err := client.creatorExportAPI.ExportTorrentCtx(ctx, torrent.Hash)
		if err != nil || len(data) == 0 || len(data) > maxCreatorTorrentSize {
			continue
		}
		mi, err := metainfo.Load(bytes.NewReader(data))
		if err != nil {
			continue
		}
		hash, _ := infohash.Parse(mi.HashInfoBytes().String())
		if hash != expectedHash {
			continue
		}
		info, err := mi.UnmarshalInfo()
		if err != nil || !content.matchesTorrent(sourceName, overrideName, sameSource, info) {
			continue
		}
		release, err := sm.acquireFileFetchSlot(ctx, instanceID)
		if err != nil {
			break
		}
		files, err := client.api.GetFilesInformationCtx(ctx, torrent.Hash)
		release()
		if err != nil || files == nil || !content.matchesLiveFiles(info, *files) {
			continue
		}
		found = append(found, info)
	}
	return found
}

func (c creatorContent) matchesLiveFiles(info metainfo.Info, files []qbt.TorrentFile) bool {
	if len(files) != len(c.files) {
		return false
	}
	seen := make([]bool, len(files))
	var root string
	for row, file := range files {
		i := file.Index
		if i < 0 || i >= len(files) || seen[i] || file.Priority == 0 || file.Progress < 1 || file.Size != c.files[i].info.Size() {
			return false
		}
		seen[i] = true
		name := info.Name
		if info.IsDir() {
			name = filepath.ToSlash(c.files[i].path)
		}
		prefix := ""
		if file.Name != name {
			var ok bool
			prefix, ok = strings.CutSuffix(file.Name, "/"+name)
			if !info.IsDir() || !ok || !creatorName(prefix) {
				return false
			}
		}
		if row == 0 {
			root = prefix
		} else if prefix != root {
			return false
		}
	}
	return true
}

func (c *torrentCreator) candidateTorrent(
	ctx context.Context,
	torrent *qbt.Torrent,
	sourcePath, sourceName, overrideName string,
	totalSize int64,
	content creatorContent,
) (sameSource bool, ok bool) {
	if torrent == nil || !filepath.IsAbs(torrent.ContentPath) ||
		torrent.Progress < 1 || torrent.AmountLeft != 0 ||
		(torrent.HasMetadata != nil && !*torrent.HasMetadata) {
		return false, false
	}
	torrentSize := cmp.Or(torrent.TotalSize, torrent.Size)
	if torrentSize > 0 && torrentSize != totalSize ||
		torrent.Size > 0 && torrent.Size != totalSize ||
		torrent.Completed > 0 && torrent.Completed < totalSize {
		return false, false
	}
	deadline := time.Unix(torrent.CompletionOn, 0).Add(creatorCompletionSlack)
	stale := torrent.CompletionOn > 0 && content.latest.After(deadline)
	cleanContent := filepath.Clean(torrent.ContentPath)
	if cleanContent == sourcePath ||
		fsops.NormalizePath(fsops.HostPaths, cleanContent) == fsops.NormalizePath(fsops.HostPaths, sourcePath) &&
			c.matchesAlias(ctx, cleanContent, content, time.Time{}, false) {
		return true, !stale
	}
	contentBase := filepath.Base(cleanContent)
	name := strings.TrimSpace(torrent.Name)
	if strings.EqualFold(contentBase, sourceName) || strings.EqualFold(name, sourceName) ||
		(overrideName != "" && (strings.EqualFold(contentBase, overrideName) || strings.EqualFold(name, overrideName))) {
		if stale && c.matchesAlias(ctx, cleanContent, content, deadline, true) {
			return true, false
		}
		return false, true
	}
	if !stale && torrentSize == totalSize && c.matchesAlias(ctx, cleanContent, content, time.Time{}, false) {
		return true, true
	}
	return false, false
}

func (c *torrentCreator) matchesAlias(ctx context.Context, path string, content creatorContent, cutoff time.Time, onInconclusive bool) bool {
	select {
	case creatorAliasSlots <- struct{}{}:
	default:
		return onInconclusive
	}
	matched := make(chan bool, 1)
	statPath := c.aliasStat
	go func() {
		defer func() { <-creatorAliasSlots }()
		if ctx.Err() != nil {
			return
		}
		matched <- creatorAliasMatches(ctx, statPath, path, content, cutoff, onInconclusive)
	}()
	select {
	case <-ctx.Done():
		return onInconclusive
	case same := <-matched:
		return same
	}
}

func creatorAliasMatches(ctx context.Context, statPath func(string) (os.FileInfo, error), path string, content creatorContent, cutoff time.Time, onInconclusive bool) bool {
	stat, err := statPath(path)
	if err != nil {
		return onInconclusive
	}
	if os.SameFile(content.root, stat) || len(content.files) == 1 && os.SameFile(content.files[0].info, stat) {
		return true
	}
	if cutoff.IsZero() || !content.root.IsDir() || !stat.IsDir() {
		return false
	}
	for _, f := range content.files {
		if !f.info.ModTime().After(cutoff) {
			continue
		}
		if ctx.Err() != nil {
			return onInconclusive
		}
		fileStat, err := statPath(filepath.Join(path, f.path))
		if err != nil {
			return onInconclusive
		}
		if os.SameFile(f.info, fileStat) {
			return true
		}
	}
	return false
}

func startCreatorSidecarLookup(ctx context.Context, path string, notBefore time.Time) <-chan *metainfo.MetaInfo {
	sidecar := make(chan *metainfo.MetaInfo, 1)
	select {
	case creatorSidecarSlot <- struct{}{}:
		go func() {
			defer func() { <-creatorSidecarSlot }()
			if ctx.Err() == nil {
				sidecar <- readCreatorSidecar(path, notBefore)
			}
		}()
	default:
		close(sidecar)
	}
	return sidecar
}

func readCreatorSidecar(path string, notBefore time.Time) *metainfo.MetaInfo {
	stat, err := os.Lstat(path)
	if err != nil || !stat.Mode().IsRegular() || stat.ModTime().Before(notBefore) {
		return nil
	}
	file, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(stat, opened) || opened.Size() > maxCreatorTorrentSize {
		return nil
	}
	mi, err := metainfo.Load(io.LimitReader(file, maxCreatorTorrentSize+1))
	if err != nil {
		return nil
	}
	return mi
}

func (c creatorContent) matchesTorrent(sourceName, overrideName string, sameSource bool, info metainfo.Info) bool {
	if info.MetaVersion != 0 || len(info.FileTree.Dir) != 0 || info.Name == "" ||
		(info.NameUtf8 != "" && info.NameUtf8 != info.Name) ||
		(!sameSource && info.Name != sourceName && (overrideName == "" || info.Name != overrideName)) ||
		info.IsDir() != c.root.IsDir() ||
		(info.IsDir() && info.Length != 0) ||
		info.PieceLength < 1<<14 || info.PieceLength > 1<<27 || info.PieceLength&(info.PieceLength-1) != 0 ||
		info.Attr != "" || len(info.SymlinkPath) > 0 {
		return false
	}
	files := info.UpvertedFiles()
	if len(files) != len(c.files) {
		return false
	}
	var total int64
	for i, f := range files {
		if f.Length != c.files[i].info.Size() || f.Length < 0 || f.Length > math.MaxInt64-total ||
			f.Attr != "" || len(f.SymlinkPath) > 0 ||
			!slices.Equal(f.Path, creatorPathParts(c.files[i].path)) ||
			(len(f.PathUtf8) > 0 && !slices.Equal(f.PathUtf8, f.Path)) {
			return false
		}
		total += f.Length
	}
	if total == 0 || len(info.Pieces)%metainfo.HashSize != 0 {
		return false
	}
	return int64(len(info.Pieces)/metainfo.HashSize) == 1+(total-1)/info.PieceLength
}

func creatorPathParts(path string) []string {
	if path == "" {
		return nil
	}
	return strings.Split(filepath.ToSlash(path), "/")
}
