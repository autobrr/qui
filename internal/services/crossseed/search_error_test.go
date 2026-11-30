// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"

	"github.com/autobrr/qui/internal/services/jackett"
)

func TestCrossSeedSearchErrorNamesTheFixForTheWait(t *testing.T) {
	until := time.Now().Add(24 * time.Hour)
	tests := []struct {
		kind    jackett.WaitKind
		want    string
		notWant string
	}{
		{kind: jackett.WaitProwlarrUnavailable, want: jackett.FixInProwlarr, notWant: "cooldown"},
		{kind: jackett.WaitProwlarrQueryLimit, want: "Retry after the indexer cooldown"},
		{kind: jackett.WaitRateLimit, want: "Retry after the indexer cooldown"},
	}
	for _, tt := range tests {
		t.Run(string(tt.kind), func(t *testing.T) {
			err := wrapCrossSeedSearchError(&jackett.RateLimitError{IndexerName: "Synthetic", Kind: tt.kind, Scope: "query", RetryAt: until})
			assert.Contains(t, err.Error(), tt.want)
			if tt.notWant != "" {
				assert.NotContains(t, err.Error(), tt.notWant)
			}
		})
	}
}
