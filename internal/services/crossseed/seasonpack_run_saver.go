// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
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
