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

const (
	postgresTimePrecision    = time.Microsecond
	remoteLstatTimePrecision = time.Second
)

func entryChange(ctx context.Context, f *models.OrphanScanFile, info *fsops.LstatInfo, mode models.FilesystemMode, backend fsops.Backend, instance *models.Instance) (reason string, err error) {
	if info.IsSymlink || (!info.IsDir && !info.Mode.IsRegular()) {
		return "path is no longer a regular file", nil
	}

	kind, size, modified := "file", info.Size, info.ModTime
	if info.IsDir {
		isUnit, err := isDiscUnitDirectory(ctx, f.FilePath, backend)
		if err != nil {
			return "", err
		}
		if !isUnit {
			return "file is now a directory", nil
		}
		kind = "disc unit"
		size, modified, err = discUnitStats(ctx, f.FilePath, backend, instance)
		if err != nil {
			return "", err
		}
	}

	if size != f.FileSize {
		return fmt.Sprintf("%s changed since the scan: size changed from %d to %d", kind, f.FileSize, size), nil
	}
	if modifiedSinceScan(f.ModifiedAt, modified, mode) {
		return kind + " changed since the scan: modification time differs", nil
	}
	return "", nil
}

func modifiedSinceScan(stored *time.Time, current time.Time, mode models.FilesystemMode) bool {
	if stored == nil || stored.IsZero() {
		return false
	}
	precision := postgresTimePrecision
	if mode == models.FilesystemModeRemote {
		precision = remoteLstatTimePrecision
	}
	return !current.Truncate(precision).Equal(stored.Truncate(precision))
}

func isDiscUnitDirectory(ctx context.Context, target string, backend fsops.Backend) (bool, error) {
	base := strings.ToUpper(backend.Paths().Base(target))
	if slices.Contains(discLayoutMarkers, base) {
		return true, nil
	}
	entries, err := backend.ReadDir(ctx, target)
	if err != nil {
		return false, fmt.Errorf("read directory: %w", err)
	}
	for _, entry := range entries {
		if entry.IsDir && slices.Contains(discLayoutMarkers, strings.ToUpper(entry.Name)) {
			return true, nil
		}
	}
	return false, nil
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
