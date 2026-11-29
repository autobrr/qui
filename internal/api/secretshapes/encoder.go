// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package secretshapes

import (
	"slices"

	"github.com/autobrr/qui/internal/backups"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/qbittorrent/prefcatalog"
	"github.com/autobrr/qui/internal/secrets"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/jackett"
)

var Encoder = secrets.NewEncoder(slices.Concat(
	models.SecretShapes(),
	qbittorrent.SecretShapes(),
	crossseed.SecretShapes(),
	backups.SecretShapes(),
	jackett.SecretShapes(),
	prefcatalog.SecretShapes(),
)...)
