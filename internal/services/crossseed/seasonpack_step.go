// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/runhistory"
)

type seasonPackRequest struct {
	name        string
	torrentData string
	instanceIDs []int
	indexer     string
	autonomous  bool

	linkedReads *linkedReads
}

type seasonPackCoverage struct {
	instanceID int
	matched    int
	total      int
	coverage   float64
}

type seasonPackCheckResult struct {
	ready            bool
	reason           string
	message          string
	matches          []seasonPackCoverage
	best             seasonPackCoverage
	thresholdSkipped bool
	run              *models.SeasonPackRun
}

type seasonPackApplyResult struct {
	recheck         *runhistory.Recheck
	outcome         packoutcome.Outcome
	message         string
	instanceID      int
	addedInstanceID int
	matched         int
	total           int
	coverage        float64
	linkMode        string
}
