// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"errors"

	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
)

type seasonPackTorrentProblem int

const (
	seasonPackTorrentReadable seasonPackTorrentProblem = iota
	seasonPackTorrentUnreadable
	seasonPackTorrentUnconfirmed
	seasonPackTorrentNoEpisodeFiles
)

func (p seasonPackTorrentProblem) outcome() packoutcome.Outcome {
	if p == seasonPackTorrentNoEpisodeFiles {
		return packoutcome.NoPlayableEpisodes
	}
	return packoutcome.UnreadableTorrent
}

func seasonPackFailureOutcome(err error) packoutcome.Outcome {
	switch {
	case errors.Is(err, errLayoutMismatch):
		return packoutcome.LayoutMismatch
	case errors.Is(err, errSkippedRecheck):
		return packoutcome.NeedsRecheck
	case errors.Is(err, errSkippedRecheckFixTag):
		return packoutcome.NeedsRecheckFixTag
	case errors.Is(err, errCoverageDrifted):
		return packoutcome.TooFewUsableEpisodes
	}
	return packoutcome.LinkFailed
}

func seasonPackRouteOutcome(status runresult.Reason) packoutcome.Outcome {
	switch status {
	case runresult.CrossSeedUnavailable:
		return packoutcome.CrossSeedUnavailable
	case runresult.CrossSeedCannotSee:
		return packoutcome.CrossSeedCannotSee
	}
	return packoutcome.LinkFailed
}

func (r *seasonPackApplyResult) clientFailed() bool {
	switch r.outcome {
	case packoutcome.CrossSeedUnavailable, packoutcome.ExistingCheckFailed, packoutcome.CoverageCheckFailed, packoutcome.AddRefused:
		return true
	}
	return false
}

func (r *seasonPackApplyResult) answerReason() string {
	if r.outcome.Applied() {
		return ""
	}
	return r.outcome.Code()
}
