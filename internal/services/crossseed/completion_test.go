// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/notifications"
)

func TestNotifyCompletionSearchPicksTheEventAndItsError(t *testing.T) {
	t.Parallel()

	added := []models.CrossSeedSearchResult{{
		Status:       models.CrossSeedSearchResultStatusAdded,
		TorrentName:  "Quiet.Harbor.2026.1080p.WEB-DL-LUMA",
		IndexerName:  "Example",
		ReleaseTitle: "Quiet.Harbor.2026.1080p.WEB-DL-LUMA",
	}}

	tests := []struct {
		name        string
		counts      sourceApplyCounts
		results     []models.CrossSeedSearchResult
		wantType    notifications.EventType
		wantError   string
		wantSamples bool
	}{
		{
			name:        "added only",
			counts:      sourceApplyCounts{added: 1},
			results:     added,
			wantType:    notifications.EventCrossSeedCompletionSucceeded,
			wantSamples: true,
		},
		{
			name:      "failed with an error sample",
			counts:    sourceApplyCounts{failed: 1, errorSamples: []string{"first error", "second error"}},
			wantType:  notifications.EventCrossSeedCompletionFailed,
			wantError: "first error",
		},
		{
			name:      "failed without an error sample",
			counts:    sourceApplyCounts{failed: 1},
			wantType:  notifications.EventCrossSeedCompletionFailed,
			wantError: "cross-seed completion failed",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			notifier := &recordingNotifier{}
			service := testService(t, Parts{Notifier: notifier})
			torrent := &qbt.Torrent{Name: "Quiet.Harbor.2026.1080p.WEB-DL-LUMA"}

			service.notifyCompletionSearch(t.Context(), 1, torrent, &TorrentSearchResponse{}, tt.results, tt.counts, time.Now())

			events := notifier.Events()
			require.Len(t, events, 1)
			require.Equal(t, tt.wantType, events[0].Type)
			require.Equal(t, tt.wantError, events[0].ErrorMessage)
			if tt.wantSamples {
				require.Contains(t, events[0].Message, "\nSamples: ")
			} else {
				require.NotContains(t, events[0].Message, "Samples:")
			}
		})
	}
}
