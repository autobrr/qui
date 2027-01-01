// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"slices"
	"strings"
	"time"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
)

const postgresTimePrecision = time.Microsecond

func entryChangedSinceScan(ctx context.Context, f *models.OrphanScanFile, mode models.FilesystemMode, backend fsops.Backend, instance *models.Instance) (bool, string, error) {
	info, err := backend.Lstat(ctx, f.FilePath)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return false, "", nil
		}
		return false, "", fmt.Errorf("stat target: %w", err)
	}
	if info.IsSymlink || (!info.IsDir && !info.Mode.IsRegular()) {
		return true, "path is no longer a regular file", nil
	}

	if info.IsDir {
		if !isDiscUnitDirectory(ctx, f.FilePath, backend) {
			return true, "file is now a directory", nil
		}
		size, newest, err := discUnitStats(ctx, f.FilePath, backend, instance)
		if err != nil {
			return false, "", err
		}
		if size != f.FileSize {
			return true, fmt.Sprintf("disc unit changed since the scan: size changed from %d to %d", f.FileSize, size), nil
		}
		if modifiedBeyondTolerance(f.ModifiedAt, newest, mode) {
			return true, "disc unit changed since the scan: modification time differs", nil
		}
		return false, "", nil
	}

	if info.Size != f.FileSize {
		return true, fmt.Sprintf("file changed since the scan: size changed from %d to %d", f.FileSize, info.Size), nil
	}
	if modifiedBeyondTolerance(f.ModifiedAt, info.ModTime, mode) {
		return true, "file changed since the scan: modification time differs", nil
	}
	return false, "", nil
}

func modifiedBeyondTolerance(stored *time.Time, current time.Time, mode models.FilesystemMode) bool {
	if stored == nil || stored.IsZero() {
		return false
	}
	diff := current.Sub(*stored)
	if diff < 0 {
		diff = -diff
	}
	if mode == models.FilesystemModeRemote {
		return diff > time.Second
	}
	return !current.Truncate(postgresTimePrecision).Equal(stored.Truncate(postgresTimePrecision))
}

func isDiscUnitDirectory(ctx context.Context, target string, backend fsops.Backend) bool {
	base := strings.ToUpper(backend.Paths().Base(target))
	if slices.Contains(discLayoutMarkers, base) {
		return true
	}
	entries, err := backend.ReadDir(ctx, target)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.IsDir && slices.Contains(discLayoutMarkers, strings.ToUpper(entry.Name)) {
			return true
		}
	}
	return false
}

func discUnitStats(ctx context.Context, target string, backend fsops.Backend, instance *models.Instance) (int64, time.Time, error) {
	d := backend.Paths()
	ch, err := backend.WalkDir(ctx, target, fsops.WalkOptions{
		IgnoreDirNames:        ignoredOrphanDirNames,
		IgnoreDirNamePrefixes: ignoredOrphanDirNamePrefixes,
		WantFileID:            true,
	})
	if err != nil {
		return 0, time.Time{}, fmt.Errorf("walk directory: %w", err)
	}
	defer func() {
		for range ch {
		}
	}()

	var total int64
	var newest time.Time
	countedAliases := make(map[fsops.FileKey]struct{})
	for entry := range ch {
		if entry.Err != nil {
			if errors.Is(entry.Err, fs.ErrNotExist) {
				continue
			}
			return 0, time.Time{}, fmt.Errorf("walk entry: %w", entry.Err)
		}
		if entry.StatErr != nil || entry.IsDir || !entry.Mode.IsRegular() {
			continue
		}
		if isIgnoredOrphanFileName(d.Base(entry.Path)) {
			continue
		}
		if entry.ModTime.After(newest) {
			newest = entry.ModTime
		}
		if key, ok := fsops.FileKeyOf(entry.FileID, instance); ok && entry.Nlinks <= 1 {
			if _, counted := countedAliases[key]; counted {
				continue
			}
			countedAliases[key] = struct{}{}
		}
		total += entry.Size
	}
	return total, newest, nil
}
