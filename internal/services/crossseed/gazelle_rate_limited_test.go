// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"bytes"
	"context"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
)

func TestCompletionLogAndNotificationShowARateLimitedLookupWithItsTime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		now := time.Now().Local()
		showsRateLimitedLookup(t, time.Date(now.Year(), now.Month(), now.Day(), 23, 59, 59, 0, time.Local), "23:59:59")
	})
}

func TestCompletionLogAndNotificationShowTheDayOfACooldownThatEndsOnAnotherDay(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		now := time.Now().Local()
		retryAt := time.Date(now.Year(), now.Month(), now.Day()+2, 14, 17, 12, 0, time.Local)
		showsRateLimitedLookup(t, retryAt, retryAt.Format(time.DateOnly)+" 14:17:12")
	})
}

func showsRateLimitedLookup(t *testing.T, retryAt time.Time, shown string) {
	t.Helper()
	settings := bothGazelleKeys()
	svc := newGazelleSeamService(t, otherTracker, settings, gazelleSiteAnswers{
		"redacted.sh": func(context.Context) (*gazellemusic.Match, error) {
			return &gazellemusic.Match{TorrentID: 42, Title: gazelleSeamName, Size: 123, Kind: gazellemusic.MatchHash, Host: "redacted.sh", TargetHash: mustParseHash(t, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), QueriedHash: mustParseHash(t, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")}, nil
		},
		"orpheus.network": func(context.Context) (*gazellemusic.Match, error) {
			return nil, &gazellemusic.RateLimitedError{Site: "Orpheus", Until: retryAt}
		},
	})
	notifier := &recordingNotifier{}
	svc.notifier = notifier
	svc.injection = newInjectionStandIn(func(context.Context, *CrossSeedRequest) (*CrossSeedResponse, error) {
		return &CrossSeedResponse{Success: true}, nil
	})
	var logs bytes.Buffer
	previousLogger := log.Logger
	log.Logger = zerolog.New(&logs).Level(zerolog.WarnLevel)
	t.Cleanup(func() { log.Logger = previousLogger })
	source := qbt.Torrent{Hash: gazelleSeamHash, Name: gazelleSeamName, Size: 123, Progress: 1, Tracker: otherTracker}

	err := svc.executeCompletionSearch(t.Context(), gazelleSeamInstanceID, &source, settings, &models.InstanceCrossSeedCompletionSettings{InstanceID: gazelleSeamInstanceID, Enabled: true})

	require.NoError(t, err)
	require.Contains(t, logs.String(), `"reason":"rate_limited"`)
	until := shown + " " + retryAt.Format("MST")
	require.Contains(t, logs.String(), `"message":"[CROSSSEED-COMPLETION] RED/OPS lookup: failed (rate limited until `+until+`)"`)
	require.Len(t, notifier.Events(), 1)
	require.Contains(t, strings.Split(notifier.Events()[0].Message, "\n"), "RED/OPS: Redacted match, Orpheus failed (rate limited until "+until+")")
}
