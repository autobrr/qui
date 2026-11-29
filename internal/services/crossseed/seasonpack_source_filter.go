// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

const (
	seasonPackNoMatchesReason       = "no_matches"
	seasonPackNoMatchesMessage      = "no matching episodes found on any instance"
	seasonPackSourceFilteredReason  = "source_filtered"
	seasonPackSourceFilteredMessage = "The source filters in Cross-Seed > Webhook excluded matching episodes"
)

func noMatchesResult(sourceFiltered bool) *seasonPackCheckResult {
	if sourceFiltered {
		return &seasonPackCheckResult{reason: seasonPackSourceFilteredReason, message: seasonPackSourceFilteredMessage}
	}
	return &seasonPackCheckResult{reason: seasonPackNoMatchesReason, message: seasonPackNoMatchesMessage}
}
