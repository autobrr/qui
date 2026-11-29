// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
)

const (
	seasonPackNoMatchesReason       = "no_matches"
	seasonPackNoMatchesMessage      = "no matching episodes found on any instance"
	seasonPackSourceFilteredReason  = "source_filtered"
	seasonPackSourceFilteredMessage = "%d matching %s excluded by source filters in Cross-Seed > Webhook"
)

func (s *Service) episodesOutsideSourceFilters(ctx context.Context, prep *seasonPackPrep, lookup *heldLookup) int {
	if !defaultsFor(triggerWebhook, prep.settings).sourceFilter.hasRules() {
		return 0
	}
	settings := *prep.settings
	settings.WebhookSourceCategories, settings.WebhookSourceTags = nil, nil
	settings.WebhookSourceExcludeCategories, settings.WebhookSourceExcludeTags = nil, nil
	unfiltered := *prep
	unfiltered.settings = &settings
	matches, _, err := s.computeCoverage(ctx, &unfiltered, lookup)
	if err != nil {
		return 0
	}
	excluded := 0
	for _, match := range matches {
		excluded = max(excluded, match.matched)
	}
	return excluded
}

func noMatchesResult(excluded int) *seasonPackCheckResult {
	if excluded > 0 {
		return &seasonPackCheckResult{
			reason:  seasonPackSourceFilteredReason,
			message: fmt.Sprintf(seasonPackSourceFilteredMessage, excluded, episodeNoun(excluded)),
		}
	}
	return &seasonPackCheckResult{
		reason:  seasonPackNoMatchesReason,
		message: seasonPackNoMatchesMessage,
	}
}

func episodeNoun(count int) string {
	if count == 1 {
		return "episode"
	}
	return "episodes"
}
