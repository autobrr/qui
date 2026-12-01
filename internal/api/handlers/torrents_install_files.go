// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"io/fs"
	"os"
	"path/filepath"
	"slices"

	"github.com/autobrr/qui/internal/database"
)

type installPaths interface {
	GetConfigPath() string
	GetDatabasePath() string
}

func (h *TorrentsHandler) SetInstallPaths(paths installPaths) {
	h.installPaths = paths
}

func (h *TorrentsHandler) isInstallFile(info fs.FileInfo) bool {
	if h.installPaths == nil {
		return false
	}
	databasePath := h.installPaths.GetDatabasePath()
	files := []string{h.installPaths.GetConfigPath(), databasePath, databasePath + "-wal", databasePath + "-shm", databasePath + "-journal"}
	files = append(files, preMigrationCopies(filepath.Dir(databasePath))...)
	return slices.ContainsFunc(files, func(path string) bool {
		installed, err := os.Stat(path)
		return err == nil && os.SameFile(info, installed)
	})
}

func preMigrationCopies(dir string) []string {
	entries, _ := os.ReadDir(dir)
	var paths []string
	for _, entry := range entries {
		if database.IsPreMigrationCopy(entry.Name()) {
			paths = append(paths, filepath.Join(dir, entry.Name()))
		}
	}
	return paths
}
