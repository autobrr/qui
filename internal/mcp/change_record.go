// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/api/ctxkeys"
	"github.com/autobrr/qui/internal/models"
)

const signedOutCaller = "no API key, authentication is disabled"

type change struct {
	tool      string
	operation string
	action    string
	instance  string
	torrents  *int
}

func (c caller) recordChange(ch change) {
	keyName := signedOutCaller
	if key, _ := c.outer.Context().Value(ctxkeys.APIKey).(*models.APIKey); key != nil {
		keyName = key.Name
	}
	event := log.Info().Str("apiKey", keyName).Str("tool", ch.tool).Str("operation", ch.operation)
	if ch.action != "" {
		event = event.Str("action", ch.action)
	}
	if ch.instance != "" {
		event = event.Str("instance", ch.instance)
	}
	if ch.torrents != nil {
		event = event.Int("torrents", *ch.torrents)
	}
	event.Msg("MCP client changed qui")
}
