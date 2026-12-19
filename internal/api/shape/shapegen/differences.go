// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

var KnownDifferences = []KnownDifference{
	{Shape: "OrphanScanFile", What: []string{
		"properties.errorMessage.nullable: the API description has true, the Go shape has none",
	}},
	{Shape: "OrphanScanRun", What: []string{
		"properties.errorMessage.nullable: the API description has true, the Go shape has none",
	}},
	{Shape: "OrphanScanSettings", What: []string{
		"properties.autoCleanupEnabled: the API description has none, the Go shape has {type: boolean}",
		"properties.autoCleanupMaxFiles: the API description has none, the Go shape has {type: integer}",
	}},
	{Shape: "OrphanScanSettingsUpdate", What: []string{
		"properties.autoCleanupEnabled: the API description has none, the Go shape has {type: boolean}",
		"properties.autoCleanupMaxFiles: the API description has none, the Go shape has {type: integer}",
	}},
}
