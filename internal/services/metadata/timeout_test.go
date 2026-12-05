// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package metadata

import (
	"net/http"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil"
)

func TestProvidersGiveUpOnAStalledRequest(t *testing.T) {
	stalls := testutil.RoundTripFunc(func(r *http.Request) (*http.Response, error) {
		<-r.Context().Done()
		return nil, r.Context().Err()
	})
	for name, provider := range map[string]Provider{
		"tvmaze": newTVMazeProvider(stalls),
		"tvdb":   newTVDBProvider("api-key", "1234", stalls),
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				_, err := provider.EpisodesInSeason(t.Context(), "Harbor Lights", 1)
				require.Error(t, err)
				require.Equal(t, 15*time.Second, time.Since(start))
			})
		})
	}
}
