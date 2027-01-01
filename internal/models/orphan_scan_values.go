// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

type OrphanScanRunStatus string

const (
	OrphanScanRunStatusPending      OrphanScanRunStatus = "pending"
	OrphanScanRunStatusScanning     OrphanScanRunStatus = "scanning"
	OrphanScanRunStatusPreviewReady OrphanScanRunStatus = "preview_ready"
	OrphanScanRunStatusDeleting     OrphanScanRunStatus = "deleting"
	OrphanScanRunStatusCompleted    OrphanScanRunStatus = "completed"
	OrphanScanRunStatusFailed       OrphanScanRunStatus = "failed"
	OrphanScanRunStatusCanceled     OrphanScanRunStatus = "canceled"
)

type OrphanScanTrigger string

const (
	OrphanScanTriggerManual    OrphanScanTrigger = "manual"
	OrphanScanTriggerScheduled OrphanScanTrigger = "scheduled"
)

type OrphanScanFileStatus string

const (
	OrphanScanFileStatusPending OrphanScanFileStatus = "pending"
	OrphanScanFileStatusDeleted OrphanScanFileStatus = "deleted"
	OrphanScanFileStatusSkipped OrphanScanFileStatus = "skipped"
	OrphanScanFileStatusFailed  OrphanScanFileStatus = "failed"
	OrphanScanFileStatusKept    OrphanScanFileStatus = "kept"
)

type OrphanScanPreviewSort string

const (
	OrphanScanPreviewSortSizeDesc          OrphanScanPreviewSort = "size_desc"
	OrphanScanPreviewSortDirectorySizeDesc OrphanScanPreviewSort = "directory_size_desc"
)
