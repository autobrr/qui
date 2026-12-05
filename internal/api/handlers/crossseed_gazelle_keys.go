// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import "github.com/autobrr/qui/internal/models"

func setGazelleKeys(settings *models.CrossSeedAutomationSettings, redacted, orpheus *string) {
	settings.RedactedAPIKey = patchSecret(redacted)
	settings.OrpheusAPIKey = patchSecret(orpheus)
}
