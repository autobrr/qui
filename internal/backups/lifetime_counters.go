// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/klauspost/compress/zstd"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	LifetimeCountersFileName = "lifetime-counters.json.zst"

	lifetimeCountersDir             = "lifetime-counters"
	lifetimeCountersVersion         = 1
	maxDecodedLifetimeCountersBytes = 512 << 20
)

var lifetimeCountersFilePattern = regexp.MustCompile(`^run-\d+_\d{8}T\d{6}Z_` + regexp.QuoteMeta(LifetimeCountersFileName) + `(\.tmp-\d+)?$`)

type lifetimeCountersFile[T any] struct {
	Version  int `json:"version"`
	Torrents []T `json:"torrents"`
}

type savedCounters struct {
	Hash               string         `json:"hash"`
	UploadedBytes      *int64         `json:"uploadedBytes"`
	DownloadedBytes    *int64         `json:"downloadedBytes"`
	ActiveSeconds      *int64         `json:"activeSeconds"`
	SeedingSeconds     *int64         `json:"seedingSeconds"`
	AddedAt            jsontext.Value `json:"addedAt"`
	CompletedAt        jsontext.Value `json:"completedAt"`
	LastSeenCompleteAt jsontext.Value `json:"lastSeenCompleteAt"`
	LastActivityAt     *int64         `json:"lastActivityAt"`
}

func (c *savedCounters) complete() (torrentCounters, error) {
	if slices.Contains([]*int64{c.UploadedBytes, c.DownloadedBytes, c.ActiveSeconds, c.SeedingSeconds, c.LastActivityAt}, nil) {
		return torrentCounters{}, errors.New("a lifetime counters record is incomplete")
	}
	counters := torrentCounters{
		Hash:            c.Hash,
		UploadedBytes:   *c.UploadedBytes,
		DownloadedBytes: *c.DownloadedBytes,
		ActiveSeconds:   *c.ActiveSeconds,
		SeedingSeconds:  *c.SeedingSeconds,
		LastActivityAt:  *c.LastActivityAt,
	}
	if err := errors.Join(
		json.Unmarshal(c.AddedAt, &counters.AddedAt),
		json.Unmarshal(c.CompletedAt, &counters.CompletedAt),
		json.Unmarshal(c.LastSeenCompleteAt, &counters.LastSeenCompleteAt),
	); err != nil {
		return torrentCounters{}, fmt.Errorf("decode lifetime counters timestamp: %w", err)
	}
	return counters, nil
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

func countersOf(torrent *qbt.Torrent, hash infohash.Hash) torrentCounters {
	return torrentCounters{
		Hash:               hash.String(),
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

func encodeLifetimeCounters(torrents []torrentCounters) ([]byte, error) {
	var buf bytes.Buffer
	zw, err := zstd.NewWriter(&buf, zstd.WithEncoderConcurrency(1))
	if err != nil {
		return nil, fmt.Errorf("create compressor: %w", err)
	}
	if err := errors.Join(json.MarshalWrite(zw, lifetimeCountersFile[torrentCounters]{Version: lifetimeCountersVersion, Torrents: torrents}), zw.Close()); err != nil {
		return nil, fmt.Errorf("encode lifetime counters: %w", err)
	}
	return buf.Bytes(), nil
}

func decodeLifetimeCounters(data []byte, items []ManifestItem) ([]torrentCounters, error) {
	hashes, err := manifestHashes(items)
	if err != nil {
		return nil, err
	}
	zr, err := zstd.NewReader(bytes.NewReader(data), zstd.WithDecoderConcurrency(1))
	if err != nil {
		return nil, fmt.Errorf("open lifetime counters: %w", err)
	}
	defer zr.Close()

	var file lifetimeCountersFile[savedCounters]
	if err := json.UnmarshalRead(io.LimitReader(zr, maxDecodedLifetimeCountersBytes), &file); err != nil {
		return nil, fmt.Errorf("decode lifetime counters: %w", err)
	}
	if file.Version != lifetimeCountersVersion {
		return nil, fmt.Errorf("unsupported lifetime counters version %d", file.Version)
	}

	seen := infohash.NewSet()
	torrents := make([]torrentCounters, 0, len(file.Torrents))
	for i := range file.Torrents {
		torrent, err := file.Torrents[i].complete()
		if err != nil {
			return nil, err
		}
		hash, err := infohash.Parse(torrent.Hash)
		if err != nil {
			return nil, fmt.Errorf("lifetime counters record: %w", err)
		}
		if !hashes.Has(hash) {
			return nil, errors.New("lifetime counters name a torrent that is not in the backup")
		}
		if !seen.Add(hash) {
			return nil, errors.New("lifetime counters name a torrent twice")
		}
		torrent.Hash = hash.String()
		torrents = append(torrents, torrent)
	}
	if seen.Len() != hashes.Len() {
		return nil, fmt.Errorf("lifetime counters cover %d of %d torrents", seen.Len(), hashes.Len())
	}
	return torrents, nil
}

func manifestHashes(items []ManifestItem) (*infohash.Set, error) {
	hashes := infohash.NewSet()
	for i := range items {
		if strings.TrimSpace(items[i].Hash) == "" {
			continue
		}
		hash, err := infohash.Parse(items[i].Hash)
		if err != nil {
			return nil, fmt.Errorf("backup torrent: %w", err)
		}
		hashes.Add(hash)
	}
	return hashes, nil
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
		_, err = decodeLifetimeCounters(data, items)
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
		torrents, err = decodeLifetimeCounters(data, manifest.Items)
	}
	if err != nil {
		log.Warn().Err(err).Int64("runID", runID).Msg("Imported lifetime counters are not readable")
		return unavailable, ""
	}

	imported := infohash.NewSet()
	for i := range items {
		if hash, err := infohash.Parse(items[i].TorrentHash); err == nil {
			imported.Add(hash)
		}
	}
	torrents = slices.DeleteFunc(torrents, func(torrent torrentCounters) bool {
		hash, err := infohash.Parse(torrent.Hash)
		return err != nil || !imported.Has(hash)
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
		if entry.IsDir() || !lifetimeCountersFilePattern.MatchString(entry.Name()) {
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
