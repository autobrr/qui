// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/klauspost/compress/zstd"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

const (
	LifetimeCountersFileName = "lifetime-counters.json.zst"

	lifetimeCountersDir             = "lifetime-counters"
	lifetimeCountersVersion         = 1
	maxDecodedLifetimeCountersBytes = 512 << 20
)

type lifetimeCountersFile struct {
	Version  int               `json:"version"`
	Torrents []torrentCounters `json:"torrents"`
}

type torrentCounters struct {
	Hash               string `json:"hash"`
	UploadedBytes      int64  `json:"uploadedBytes"`
	DownloadedBytes    int64  `json:"downloadedBytes"`
	ActiveSeconds      int64  `json:"activeSeconds"`
	SeedingSeconds     int64  `json:"seedingSeconds"`
	AddedAt            *int64 `json:"addedAt"`
	CompletedAt        *int64 `json:"completedAt"`
	LastSeenCompleteAt *int64 `json:"lastSeenCompleteAt"`
	LastActivityAt     int64  `json:"lastActivityAt"`
}

func countersOf(torrent *qbt.Torrent) torrentCounters {
	return torrentCounters{
		Hash:               counterHash(torrent.Hash),
		UploadedBytes:      torrent.Uploaded,
		DownloadedBytes:    torrent.Downloaded,
		ActiveSeconds:      torrent.TimeActive,
		SeedingSeconds:     torrent.SeedingTime,
		AddedAt:            knownTimestamp(torrent.AddedOn),
		CompletedAt:        knownTimestamp(torrent.CompletionOn),
		LastSeenCompleteAt: knownTimestamp(torrent.SeenComplete),
		LastActivityAt:     torrent.LastActivity,
	}
}

func knownTimestamp(ts int64) *int64 {
	if known := qbittorrent.NormalizeCompletionTimestamp(ts); known != 0 {
		return &known
	}
	return nil
}

func counterHash(hash string) string {
	return strings.ToLower(strings.TrimSpace(hash))
}

func encodeLifetimeCounters(torrents []torrentCounters) ([]byte, error) {
	var buf bytes.Buffer
	zw, err := zstd.NewWriter(&buf, zstd.WithEncoderConcurrency(1))
	if err != nil {
		return nil, fmt.Errorf("create compressor: %w", err)
	}
	if err := errors.Join(json.MarshalWrite(zw, lifetimeCountersFile{Version: lifetimeCountersVersion, Torrents: torrents}), zw.Close()); err != nil {
		return nil, fmt.Errorf("encode lifetime counters: %w", err)
	}
	return buf.Bytes(), nil
}

func decodeLifetimeCounters(data []byte, hashes map[string]struct{}) ([]torrentCounters, error) {
	zr, err := zstd.NewReader(bytes.NewReader(data), zstd.WithDecoderConcurrency(1))
	if err != nil {
		return nil, fmt.Errorf("open lifetime counters: %w", err)
	}
	defer zr.Close()

	var file lifetimeCountersFile
	if err := json.UnmarshalRead(io.LimitReader(zr, maxDecodedLifetimeCountersBytes), &file); err != nil {
		return nil, fmt.Errorf("decode lifetime counters: %w", err)
	}
	if file.Version != lifetimeCountersVersion {
		return nil, fmt.Errorf("unsupported lifetime counters version %d", file.Version)
	}

	seen := make(map[string]struct{}, len(file.Torrents))
	for _, torrent := range file.Torrents {
		if _, ok := hashes[torrent.Hash]; !ok {
			return nil, errors.New("lifetime counters name a torrent that is not in the backup")
		}
		if _, ok := seen[torrent.Hash]; ok {
			return nil, errors.New("lifetime counters name a torrent twice")
		}
		seen[torrent.Hash] = struct{}{}
	}
	if len(seen) != len(hashes) {
		return nil, fmt.Errorf("lifetime counters cover %d of %d torrents", len(seen), len(hashes))
	}
	return file.Torrents, nil
}

func manifestHashes(items []ManifestItem) map[string]struct{} {
	hashes := make(map[string]struct{}, len(items))
	for _, item := range items {
		if hash := counterHash(item.Hash); hash != "" {
			hashes[hash] = struct{}{}
		}
	}
	return hashes
}

func (s *Service) saveLifetimeCounters(ctx context.Context, runID int64, torrents []torrentCounters) (*models.LifetimeCounters, string) {
	relPath, size, err := s.writeLifetimeCounters(ctx, runID, torrents)
	if err != nil {
		log.Warn().Err(err).Int64("runID", runID).Msg("Failed to save lifetime counters; the backup continues without them")
		return &models.LifetimeCounters{State: models.LifetimeCountersUnavailable}, ""
	}
	return &models.LifetimeCounters{State: models.LifetimeCountersAvailable, SizeBytes: size}, relPath
}

func (s *Service) writeLifetimeCounters(ctx context.Context, runID int64, torrents []torrentCounters) (string, int64, error) {
	if err := ctx.Err(); err != nil {
		return "", 0, err
	}
	if s.root == "" {
		return "", 0, errors.New("backup directory not configured")
	}

	data, err := encodeLifetimeCounters(torrents)
	if err != nil {
		return "", 0, err
	}

	dir := filepath.Join(s.root, lifetimeCountersDir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", 0, fmt.Errorf("create lifetime counters directory: %w", err)
	}

	name := fmt.Sprintf("run-%d_%s_%s", runID, s.now().UTC().Format("20060102T150405Z"), LifetimeCountersFileName)
	tmp, err := os.CreateTemp(dir, name+".tmp-*")
	if err != nil {
		return "", 0, fmt.Errorf("create lifetime counters file: %w", err)
	}
	defer func() { _ = os.Remove(tmp.Name()) }()

	_, writeErr := tmp.Write(data)
	if err := errors.Join(writeErr, tmp.Sync(), tmp.Close()); err != nil {
		return "", 0, fmt.Errorf("write lifetime counters file: %w", err)
	}
	if err := os.Rename(tmp.Name(), filepath.Join(dir, name)); err != nil {
		return "", 0, fmt.Errorf("publish lifetime counters file: %w", err)
	}
	return path.Join("backups", lifetimeCountersDir, name), int64(len(data)), nil
}

func (s *Service) loadLifetimeCounters(run *models.BackupRun, items []ManifestItem) (*models.LifetimeCounters, []byte) {
	if run.LifetimeCounters == nil || run.LifetimeCounters.State != models.LifetimeCountersAvailable {
		return run.LifetimeCounters, nil
	}

	data, err := os.ReadFile(s.ResolveBackupPath(run.LifetimeCountersPath))
	if err == nil {
		_, err = decodeLifetimeCounters(data, manifestHashes(items))
	}
	if err != nil {
		log.Warn().Err(err).Int64("runID", run.ID).Msg("Saved lifetime counters are not readable")
		return &models.LifetimeCounters{State: models.LifetimeCountersUnavailable}, nil
	}
	return run.LifetimeCounters, data
}

func (s *Service) importLifetimeCounters(ctx context.Context, runID int64, manifest *Manifest, items []models.BackupItem, archivedPath string) (*models.LifetimeCounters, string) {
	unavailable := &models.LifetimeCounters{State: models.LifetimeCountersUnavailable}
	if manifest.LifetimeCounters.State != models.LifetimeCountersAvailable {
		return unavailable, ""
	}
	if archivedPath == "" {
		log.Warn().Int64("runID", runID).Msg("Imported archive is missing its lifetime counters")
		return unavailable, ""
	}

	data, err := os.ReadFile(archivedPath)
	var torrents []torrentCounters
	if err == nil {
		torrents, err = decodeLifetimeCounters(data, manifestHashes(manifest.Items))
	}
	if err != nil {
		log.Warn().Err(err).Int64("runID", runID).Msg("Imported lifetime counters are not readable")
		return unavailable, ""
	}

	imported := make(map[string]struct{}, len(items))
	for i := range items {
		imported[counterHash(items[i].TorrentHash)] = struct{}{}
	}
	torrents = slices.DeleteFunc(torrents, func(torrent torrentCounters) bool {
		_, ok := imported[torrent.Hash]
		return !ok
	})
	return s.saveLifetimeCounters(ctx, runID, torrents)
}

func (s *Service) cleanupOrphanedLifetimeCounters(ctx context.Context) {
	if s.root == "" {
		return
	}
	dir := filepath.Join(s.root, lifetimeCountersDir)
	entries, err := os.ReadDir(dir)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			log.Warn().Err(err).Msg("Failed to read the lifetime counters directory for cleanup")
		}
		return
	}

	paths, err := s.store.ListLifetimeCountersPaths(ctx)
	if err != nil {
		log.Warn().Err(err).Msg("Failed to list referenced lifetime counters; skipping cleanup")
		return
	}
	referenced := make(map[string]struct{}, len(paths))
	for _, rel := range paths {
		referenced[path.Base(rel)] = struct{}{}
	}

	cutoff := s.now().Add(-orphanBlobMinAge)
	var orphans []string
	for _, entry := range entries {
		if entry.IsDir() || !strings.Contains(entry.Name(), "_"+LifetimeCountersFileName) {
			continue
		}
		if _, ok := referenced[entry.Name()]; ok {
			continue
		}
		if info, err := entry.Info(); err != nil || info.ModTime().After(cutoff) {
			continue
		}
		orphans = append(orphans, filepath.Join(dir, entry.Name()))
	}
	s.deleteFilesParallel(ctx, orphans)
}
