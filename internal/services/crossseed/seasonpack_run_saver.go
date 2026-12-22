// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
)

func saveSeasonPackRun(ctx context.Context, store seasonPackRunCreator, run *models.SeasonPackRun) {
	if store == nil || run == nil {
		return
	}
	if _, err := store.Create(ctx, run); err != nil {
		log.Warn().Err(err).Str("torrentName", run.TorrentName).Str("phase", run.Phase).
			Msg("failed to record season pack run")
	}
}

func (s *Service) recordApplyRun(
	ctx context.Context,
	torrentName string,
	outcome packoutcome.Outcome,
	message string,
	instanceID, addedInstanceID, matchedEpisodes, totalEpisodes int,
	coverage float64,
	linkMode string,
) {
	run := &models.SeasonPackRun{
		TorrentName:     torrentName,
		Phase:           "apply",
		Status:          string(outcome.RunStatus()),
		Reason:          outcome.Code(),
		Message:         message,
		MatchedEpisodes: matchedEpisodes,
		TotalEpisodes:   totalEpisodes,
		Coverage:        coverage,
		LinkMode:        linkMode,
	}

	if instanceID > 0 {
		run.InstanceID = &instanceID
	}
	if addedInstanceID > 0 {
		run.AddedInstanceID = &addedInstanceID
	}
	saveSeasonPackRun(ctx, s.seasonPackRunStore, run)
}
