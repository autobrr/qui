// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"strconv"
	"strings"
	"syscall"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/hardlink"
	"github.com/autobrr/qui/pkg/sharedextents"
)

func newLocalMatch(instance *models.Instance, cached *qbittorrent.CrossInstanceTorrentView, matchType string) LocalMatch {
	return LocalMatch{
		InstanceID:    instance.ID,
		InstanceName:  instance.Name,
		Hash:          cached.Hash,
		Name:          cached.Name,
		Size:          cached.Size,
		Progress:      cached.Progress,
		SavePath:      cached.SavePath,
		ContentPath:   cached.ContentPath,
		Category:      cached.Category,
		Tags:          cached.Tags,
		State:         string(cached.State),
		Tracker:       cached.Tracker,
		TrackerHealth: string(cached.TrackerHealth),
		MatchType:     matchType,
	}
}

type localMatchContext struct {
	ctx                   context.Context
	svc                   *Service
	sourceInstanceID      int
	sourceInstance        *models.Instance
	sourceHash            string
	sourceSavePath        string
	sourceContentPath     string
	sourceHasFileIdentity bool
	sourceLocal           bool
	trustedIdentityOnly   bool

	fetched        bool
	sourceFilesErr error
	sourceFiles    qbt.TorrentFiles
	batchFiles     map[string]qbt.TorrentFiles

	fileIDsFetched bool
	sourceFileIDs  map[fsops.FileKey]struct{}
	sourceIDsErr   error

	candidateFilesErr error
	verificationErr   error
}

func (m *localMatchContext) filesFor(instanceID int, hash string) (qbt.TorrentFiles, error) {
	if files, ok := m.batchFiles[cacheKeyForTorrentFiles(instanceID, hash)]; ok {
		return files, nil
	}
	return m.svc.getTorrentFilesCached(m.ctx, m.svc.syncManager, instanceID, hash)
}

func (m *localMatchContext) getSourceFiles() error {
	if m.fetched {
		return m.sourceFilesErr
	}
	m.fetched = true

	srcFiles, err := m.filesFor(m.sourceInstanceID, m.sourceHash)
	if err != nil {
		m.sourceFilesErr = err
		return err
	}

	if len(srcFiles) == 0 {
		m.sourceFilesErr = fmt.Errorf("source torrent %s returned empty file list", m.sourceHash)
		return m.sourceFilesErr
	}

	m.setSourceFiles(srcFiles)
	return nil
}

func (m *localMatchContext) useSourceFiles(files qbt.TorrentFiles) {
	if !m.fetched {
		m.fetched = true
		m.setSourceFiles(files)
	}
}

func (m *localMatchContext) setSourceFiles(files qbt.TorrentFiles) {
	m.sourceFiles = contentFiles(files, normalizerForService(m.svc))
}

func (m *localMatchContext) getSourceFileIDs() map[fsops.FileKey]struct{} {
	if m.fileIDsFetched {
		return m.sourceFileIDs
	}
	m.fileIDsFetched = true

	if err := m.getSourceFiles(); err != nil {
		return nil
	}

	backend, err := m.svc.placement.getBackendForInstance(m.ctx, m.sourceInstanceID, m.identity())
	if err != nil {
		m.sourceIDsErr = fmt.Errorf("resolve filesystem backend for instance %d: %w", m.sourceInstanceID, err)
		if m.verificationErr == nil {
			m.verificationErr = m.sourceIDsErr
		}
		return nil
	}

	ids := make(map[fsops.FileKey]struct{})
	if err := forEachLocalFileID(m.ctx, backend, m.sourceSavePath, m.sourceFiles, func(id hardlink.FileID, nlink uint64) bool {
		if key, ok := fsops.FileKeyOf(id, m.sourceInstance); ok && nlink > 1 {
			ids[key] = struct{}{}
		}
		return true
	}); err != nil {
		m.sourceIDsErr = fmt.Errorf("source torrent %s: %w", m.sourceHash, err)
		if m.verificationErr == nil {
			m.verificationErr = m.sourceIDsErr
		}
	}
	m.sourceFileIDs = ids
	return m.sourceFileIDs
}

func candidateSharesSourceFileID(
	ctx context.Context,
	backend fsops.Backend,
	candidateInstance *models.Instance,
	sourceIDs map[fsops.FileKey]struct{},
	candidateSavePath string,
	candidateFiles qbt.TorrentFiles,
) (bool, error) {
	shared := false
	err := forEachLocalFileID(ctx, backend, candidateSavePath, candidateFiles, func(id hardlink.FileID, _ uint64) bool {
		key, ok := fsops.FileKeyOf(id, candidateInstance)
		if _, found := sourceIDs[key]; ok && found {
			shared = true
			return false
		}
		return true
	})
	if shared {
		return true, nil
	}
	return false, err
}

func (m *localMatchContext) identity() models.FilesystemCapability {
	if m.trustedIdentityOnly {
		return models.CapabilityTrustedIdentity
	}
	return models.CapabilityIdentity
}

func (s *Service) localLinkedMatchType(
	matchCtx *localMatchContext,
	candidateInstance *models.Instance,
	candidate *qbittorrent.CrossInstanceTorrentView,
) string {
	if matchCtx == nil || !matchCtx.sourceHasFileIdentity ||
		candidateInstance == nil || candidate == nil || candidate.ContentPath == "" {
		return ""
	}
	if !models.FilesystemCapabilitiesOf(candidateInstance).Has(matchCtx.identity()) {
		return ""
	}

	if err := matchCtx.getSourceFiles(); err != nil {
		return ""
	}
	sourceIDs := matchCtx.getSourceFileIDs()
	var filesShareAllocation func(sourcePath, candidatePath string) (bool, error)
	if matchCtx.sourceLocal && models.FilesystemAccessMode(candidateInstance) == models.FilesystemModeLocal {
		filesShareAllocation = s.filesShareAllocation
	}
	if len(sourceIDs) == 0 && filesShareAllocation == nil {
		return ""
	}

	candidateFiles, ok := matchCtx.getLocalMatchCandidateFiles(candidate)
	if !ok {
		return ""
	}
	candidateFiles = contentFiles(candidateFiles, normalizerForService(s))

	candidateBackend, err := s.placement.getBackendForInstance(matchCtx.ctx, candidateInstance.ID, matchCtx.identity())
	if err != nil {
		if matchCtx.verificationErr == nil {
			matchCtx.verificationErr = fmt.Errorf("resolve filesystem backend for instance %d: %w", candidateInstance.ID, err)
		}
		return ""
	}

	shared, err := candidateSharesSourceFileID(matchCtx.ctx, candidateBackend, candidateInstance, sourceIDs, candidate.SavePath, candidateFiles)
	if shared {
		return matchTypeHardlink
	}
	if err != nil && matchCtx.verificationErr == nil {
		matchCtx.verificationErr = fmt.Errorf("candidate torrent %s: %w", candidate.Hash, err)
	}

	if filesShareAllocation == nil {
		return ""
	}
	sourceBackend, err := s.placement.getBackendForInstance(matchCtx.ctx, matchCtx.sourceInstanceID, matchCtx.identity())
	if err != nil {
		if matchCtx.verificationErr == nil {
			matchCtx.verificationErr = fmt.Errorf("resolve filesystem backend for instance %d: %w", matchCtx.sourceInstanceID, err)
		}
		return ""
	}
	pairs := pairLocalTorrentFiles(
		matchCtx.ctx,
		sourceBackend, matchCtx.sourceInstance,
		candidateBackend, candidateInstance,
		matchCtx.sourceSavePath,
		matchCtx.sourceFiles,
		candidate.SavePath,
		candidateFiles,
	)
	for _, pair := range pairs {
		shared, err := filesShareAllocation(pair.sourcePath, pair.candidatePath)
		if errors.Is(err, sharedextents.ErrUnsupported) {
			continue
		}
		if err != nil {
			if matchCtx.verificationErr == nil {
				matchCtx.verificationErr = err
			}
			return ""
		}
		if shared {
			return matchTypeReflink
		}
	}
	return ""
}

func (m *localMatchContext) getLocalMatchCandidateFiles(
	candidate *qbittorrent.CrossInstanceTorrentView,
) (qbt.TorrentFiles, bool) {
	candidateFiles, err := m.filesFor(candidate.InstanceID, candidate.Hash)
	if err == nil && len(candidateFiles) == 0 {
		err = fmt.Errorf("candidate torrent %s returned empty file list", candidate.Hash)
	}
	if err != nil {
		if m.candidateFilesErr == nil {
			m.candidateFilesErr = err
		}
		return nil, false
	}
	return candidateFiles, true
}

func forEachLocalFileID(ctx context.Context, backend fsops.Backend, savePath string, files qbt.TorrentFiles, fn func(id hardlink.FileID, nlink uint64) bool) error {
	return forEachLocalTorrentFile(ctx, backend, savePath, files, func(_ qbt.TorrentFile, _ string, info *fsops.LstatInfo) bool {
		if info.FileID.IsZero() {
			return true
		}
		return fn(info.FileID, info.Nlinks)
	})
}

type localFilePair struct {
	sourcePath    string
	candidatePath string
}

type localTorrentFile struct {
	file           qbt.TorrentFile
	fullPath       string
	fileID         fsops.FileKey
	hasFileID      bool
	normalizedPath string
	basename       string
}

func pairLocalTorrentFiles(
	ctx context.Context,
	sourceBackend fsops.Backend,
	sourceInstance *models.Instance,
	candidateBackend fsops.Backend,
	candidateInstance *models.Instance,
	sourceSavePath string,
	sourceFiles qbt.TorrentFiles,
	candidateSavePath string,
	candidateFiles qbt.TorrentFiles,
) []localFilePair {
	source := collectLocalTorrentFiles(ctx, sourceBackend, sourceInstance, sourceSavePath, sourceFiles)
	candidate := collectLocalTorrentFiles(ctx, candidateBackend, candidateInstance, candidateSavePath, candidateFiles)

	sourceByPath := indexLocalFiles(source, func(file localTorrentFile) string {
		return localFileSizeKey(file.normalizedPath, file.file.Size)
	})
	candidateByPath := indexLocalFiles(candidate, func(file localTorrentFile) string {
		return localFileSizeKey(file.normalizedPath, file.file.Size)
	})
	sourceByBasename := indexLocalFiles(source, func(file localTorrentFile) string {
		return localFileSizeKey(file.basename, file.file.Size)
	})
	candidateByBasename := indexLocalFiles(candidate, func(file localTorrentFile) string {
		return localFileSizeKey(file.basename, file.file.Size)
	})

	var pairs []localFilePair
	pairedSource := make(map[int]struct{})
	pairedCandidate := make(map[int]struct{})
	for key, sourceIndexes := range sourceByPath {
		candidateIndexes := candidateByPath[key]
		if len(sourceIndexes) != 1 || len(candidateIndexes) != 1 {
			continue
		}
		sourceIndex := sourceIndexes[0]
		candidateIndex := candidateIndexes[0]
		if sameLocalFile(source[sourceIndex], candidate[candidateIndex]) {
			continue
		}
		pairs = append(pairs, localFilePair{
			sourcePath:    source[sourceIndex].fullPath,
			candidatePath: candidate[candidateIndex].fullPath,
		})
		pairedSource[sourceIndex] = struct{}{}
		pairedCandidate[candidateIndex] = struct{}{}
	}

	for key, sourceIndexes := range sourceByBasename {
		candidateIndexes := candidateByBasename[key]
		if len(sourceIndexes) != 1 || len(candidateIndexes) != 1 {
			continue
		}
		sourceIndex := sourceIndexes[0]
		candidateIndex := candidateIndexes[0]
		if _, ok := pairedSource[sourceIndex]; ok {
			continue
		}
		if _, ok := pairedCandidate[candidateIndex]; ok {
			continue
		}
		if sameLocalFile(source[sourceIndex], candidate[candidateIndex]) {
			continue
		}
		pairs = append(pairs, localFilePair{
			sourcePath:    source[sourceIndex].fullPath,
			candidatePath: candidate[candidateIndex].fullPath,
		})
	}
	return pairs
}

func collectLocalTorrentFiles(ctx context.Context, backend fsops.Backend, instance *models.Instance, savePath string, files qbt.TorrentFiles) []localTorrentFile {
	localFiles := make([]localTorrentFile, 0, len(files))
	_ = forEachLocalTorrentFile(ctx, backend, savePath, files, func(file qbt.TorrentFile, fullPath string, info *fsops.LstatInfo) bool {
		if file.Size == 0 {
			return true
		}
		normalizedPath := normalizeTorrentRelativePath(file.Name)
		fileID, hasFileID := fsops.FileKeyOf(info.FileID, instance)
		localFiles = append(localFiles, localTorrentFile{
			file:           file,
			fullPath:       fullPath,
			fileID:         fileID,
			hasFileID:      hasFileID,
			normalizedPath: normalizedPath,
			basename:       path.Base(normalizedPath),
		})
		return true
	})
	return localFiles
}

func sameLocalFile(source, candidate localTorrentFile) bool {
	return source.hasFileID && candidate.hasFileID && source.fileID == candidate.fileID
}

func indexLocalFiles(files []localTorrentFile, keyFn func(localTorrentFile) string) map[string][]int {
	index := make(map[string][]int, len(files))
	for i, file := range files {
		key := keyFn(file)
		index[key] = append(index[key], i)
	}
	return index
}

func localFileSizeKey(name string, size int64) string {
	return name + "|" + strconv.FormatInt(size, 10)
}

func normalizeTorrentRelativePath(name string) string {
	return strings.ToLower(path.Clean(name))
}

func forEachLocalTorrentFile(
	ctx context.Context,
	backend fsops.Backend,
	savePath string,
	files qbt.TorrentFiles,
	fn func(file qbt.TorrentFile, fullPath string, info *fsops.LstatInfo) bool,
) error {
	d := backend.Paths()
	base := d.Clean(d.FromSlash(savePath))
	if !d.IsAbs(base) {
		return nil
	}

	type resolved struct {
		file     qbt.TorrentFile
		fullPath string
	}
	entries := make([]resolved, 0, len(files))
	paths := make([]string, 0, len(files))
	for _, file := range files {
		fullPath, ok := resolveLocalTorrentFile(d, base, file.Name)
		if !ok {
			entries = append(entries, resolved{file: file})
			continue
		}
		entries = append(entries, resolved{file: file, fullPath: fullPath})
		paths = append(paths, fullPath)
	}
	batch, batched := backend.(fsops.BatchStater)
	var infos []*fsops.LstatInfo
	var errs []error
	if batched {
		infos, errs = batch.LstatBatch(ctx, paths)
	}

	var firstErr error
	next := 0
	for _, entry := range entries {
		if entry.fullPath == "" {
			if firstErr == nil {
				firstErr = fmt.Errorf("torrent file name %q cannot be resolved under the save path", entry.file.Name)
			}
			continue
		}
		var info *fsops.LstatInfo
		var err error
		if batched {
			info, err = infos[next], errs[next]
		} else {
			info, err = backend.Lstat(ctx, entry.fullPath)
		}
		next++
		if err != nil {
			if firstErr == nil && !errors.Is(err, fs.ErrNotExist) && !errors.Is(err, syscall.ENOTDIR) {
				firstErr = err
			}
			continue
		}
		if !info.Mode.IsRegular() {
			continue
		}
		if !fn(entry.file, entry.fullPath, info) {
			return firstErr
		}
	}
	return firstErr
}

func resolveLocalTorrentFile(d fsops.PathDialect, base, name string) (string, bool) {
	if name == "" || strings.ContainsRune(name, '\\') ||
		strings.HasPrefix(name, "/") ||
		hasWindowsDrivePrefix(name) {
		return "", false
	}

	cleanName := path.Clean(name)
	if cleanName == "." || cleanName == ".." || strings.HasPrefix(cleanName, "../") {
		return "", false
	}

	fullPath := d.Join(base, d.FromSlash(cleanName))
	rel, err := d.Rel(base, fullPath)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+d.Separator()) {
		return "", false
	}
	return fullPath, true
}

func hasWindowsDrivePrefix(name string) bool {
	return len(name) >= 2 &&
		((name[0] >= 'a' && name[0] <= 'z') || (name[0] >= 'A' && name[0] <= 'Z')) &&
		name[1] == ':'
}
