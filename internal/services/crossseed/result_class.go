// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"encoding/json"

	"github.com/autobrr/qui/internal/services/crossseed/runresult"
)

type ResultClass = runresult.Class

const (
	ClassAdded    = runresult.ClassAdded
	ClassExists   = runresult.ClassExists
	ClassSkipped  = runresult.ClassSkipped
	ClassStranded = runresult.ClassStranded
	ClassFailed   = runresult.ClassFailed
)

func (r InstanceCrossSeedResult) class() ResultClass {
	return r.Status.Class()
}

func (r AddResult) Class() ResultClass {
	switch r.Outcome {
	case AddRefused:
		return r.Status.Class()
	case AddLeftPaused:
		return ClassStranded
	default:
		return ClassAdded
	}
}

func (r InstanceCrossSeedResult) MarshalJSON() ([]byte, error) {
	type plainResult InstanceCrossSeedResult
	return json.Marshal(struct {
		plainResult
		Class ResultClass `json:"class"`
	}{plainResult(r), r.class()})
}
