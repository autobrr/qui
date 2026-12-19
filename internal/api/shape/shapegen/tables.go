// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	"reflect"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/orphanscan"
)

var Qui = Tables{
	Names: map[string]string{
		"handlers.OrphanScanSettingsPayload": "OrphanScanSettingsUpdate",
		"handlers.orphanScanRunResponse":     "OrphanScanRun",
		"orphanscan.ScanProgress":            "OrphanScanProgress",
	},
	Notes: map[string]map[string]string{
		"orphanscan.ScanProgress": {"": `desc:"How far a scan has come. Present only while this qui process runs the scan; a run left from before a restart has none."`},
	},
	ClosedSets: []reflect.Type{
		reflect.TypeFor[models.FilesystemMode](),
		reflect.TypeFor[models.OrphanScanFileStatus](),
		reflect.TypeFor[models.OrphanScanPreviewSort](),
		reflect.TypeFor[models.OrphanScanRunStatus](),
		reflect.TypeFor[models.OrphanScanTrigger](),
		reflect.TypeFor[orphanscan.ScanStage](),
	},
}
