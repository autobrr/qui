// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"

	"github.com/autobrr/qui/internal/services/jackett"
)

func TestCrossSeedSearchErrorNamesTheFixForUnavailableInProwlarr(t *testing.T) {
	err := wrapCrossSeedSearchError(&jackett.RateLimitError{IndexerName: "Synthetic", Kind: jackett.WaitProwlarrUnavailable, Scope: "query", RetryAt: time.Now().Add(24 * time.Hour)})
	assert.Contains(t, err.Error(), jackett.FixInProwlarr)
	assert.NotContains(t, err.Error(), "cooldown")
}
