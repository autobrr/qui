// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"testing"
	"time"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/pkg/timeouts"
)

func FuzzComputeSearchTimeoutAllowsEachIndexerTimeout(f *testing.F) {
	f.Add([]byte{})
	f.Add([]byte{30})
	f.Add([]byte{0})
	f.Add([]byte{0xff})
	f.Add([]byte{5, 60, 30})
	f.Add([]byte{5, 5})
	f.Add([]byte{120, 0, 3})
	f.Add(make([]byte, 60))
	f.Fuzz(func(t *testing.T, raw []byte) {
		indexers := make([]*models.TorznabIndexer, len(raw))
		want := timeouts.AdaptiveSearchTimeout(len(raw))
		for i, b := range raw {
			seconds := int(int8(b))
			indexers[i] = &models.TorznabIndexer{ID: i + 1, TimeoutSeconds: seconds}
			if seconds <= 0 {
				seconds = 30
			}
			want = max(want, time.Duration(seconds)*time.Second)
		}
		if got := computeSearchTimeout(indexers); got != want {
			t.Fatalf("computeSearchTimeout(%v) = %s, want %s", raw, got, want)
		}
	})
}
