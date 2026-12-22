// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package scheduleddelete

import "errors"

var ErrInvalidTerms = errors.New("a Scheduled delete needs a seeding time or a ratio, and each one that is set must be greater than zero")

type Terms struct {
	seedingTimeSeconds int64
	ratio              float64
	deleteFiles        bool
	blockCrossSeeds    bool
}

func NewTerms(seedingTimeSeconds *int64, ratio *float64, deleteFiles, blockCrossSeeds bool) (Terms, error) {
	if seedingTimeSeconds == nil && ratio == nil ||
		seedingTimeSeconds != nil && *seedingTimeSeconds <= 0 ||
		ratio != nil && *ratio <= 0 {
		return Terms{}, ErrInvalidTerms
	}
	terms := Terms{deleteFiles: deleteFiles, blockCrossSeeds: blockCrossSeeds}
	if seedingTimeSeconds != nil {
		terms.seedingTimeSeconds = *seedingTimeSeconds
	}
	if ratio != nil {
		terms.ratio = *ratio
	}
	return terms, nil
}

func (t Terms) SeedingTimeSeconds() (int64, bool) {
	return t.seedingTimeSeconds, t.seedingTimeSeconds > 0
}

func (t Terms) Ratio() (float64, bool) {
	return t.ratio, t.ratio > 0
}

func (t Terms) DeleteFiles() bool {
	return t.deleteFiles
}

func (t Terms) BlockCrossSeeds() bool {
	return t.blockCrossSeeds
}

func (t Terms) nullable() (seedingTime *int64, ratio *float64) {
	if seconds, ok := t.SeedingTimeSeconds(); ok {
		seedingTime = &seconds
	}
	if value, ok := t.Ratio(); ok {
		ratio = &value
	}
	return seedingTime, ratio
}
