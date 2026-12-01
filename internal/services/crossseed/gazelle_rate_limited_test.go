// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"bytes"
	"context"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
)

func TestLookupRefusedPastTheSearchLimitReportsRateLimitedUntilTheCooldownEnds(t *testing.T) {
	prevTimeout := gazelleSearchTimeout
	gazelleSearchTimeout = 50 * time.Millisecond
	t.Cleanup(func() { gazelleSearchTimeout = prevTimeout })
	site := newCooldownSite(refuseIndexCallsFor(time.Second))
	rig := newGazelleCooldownRig(t, site)
	rig.svc.gazelleSlots = gazellemusic.NewUnpacedRequestSlots()

	beforeRefusal := time.Now()
	rig.refuseKeyCheck(t)
	afterRefusal := time.Now()
	resp, err := rig.svc.SearchTorrentMatches(t.Context(), gazelleSeamInstanceID, mustParseHash(t, gazelleSeamHash), TorrentSearchOptions{})

	require.NoError(t, err)
	lookup := gazelleLookupOf(t, resp.GazelleLookups, "orpheus.network")
	require.Equal(t, GazelleFailed, lookup.Status)
	require.Equal(t, GazelleReasonRateLimited, lookup.Reason)
	require.False(t, lookup.RetryAt.Before(beforeRefusal.Add(time.Second)), "retryAt %s is before the cooldown can end", lookup.RetryAt)
	require.False(t, lookup.RetryAt.After(afterRefusal.Add(time.Second)), "retryAt %s is after the cooldown ends", lookup.RetryAt)
	require.False(t, gazelleCooldownDue(resp.GazelleLookups, false), "a rate-limited lookup writes no RED/OPS stamp")
	require.Len(t, site.seen(), 1, "only the refused key check reached the site")
}

func TestCompletionLogAndNotificationShowARateLimitedLookupWithItsTime(t *testing.T) {
	settings := bothGazelleKeys()
	retryAt := time.Date(2026, time.December, 1, 14, 17, 12, 0, time.Local)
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
	until := "14:17:12 " + retryAt.Format("MST")
	require.Contains(t, logs.String(), `"message":"[CROSSSEED-COMPLETION] RED/OPS lookup: failed (rate limited until `+until+`)"`)
	require.Len(t, notifier.Events(), 1)
	require.Contains(t, strings.Split(notifier.Events()[0].Message, "\n"), "RED/OPS: Redacted match, Orpheus failed (rate limited until "+until+")")
}
