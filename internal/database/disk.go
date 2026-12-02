// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

const maxLowDiskLimitBytes = 1_000_000_000

func LowDiskLimit(totalBytes int64) int64 {
	return min(maxLowDiskLimitBytes, totalBytes/20)
}

func PreMigrationCopyFits(databaseBytes, freeBytes, totalBytes int64) bool {
	return freeBytes-databaseBytes >= LowDiskLimit(totalBytes)
}
