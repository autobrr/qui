// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package update

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/pkg/version"
)

func TestServiceSetEnabledDuringCheckUpdates(t *testing.T) {
	svc := NewService(zerolog.Nop(), false, "v1.0.0", "qui-test", version.ChannelStable)
	svc.releaseChecker = nil

	var wg sync.WaitGroup
	wg.Go(func() { svc.SetEnabled(false) })
	wg.Go(func() { svc.CheckUpdates(t.Context()) })
	wg.Wait()
}

type releaseSequence struct {
	releases []*version.Release
}

func (s *releaseSequence) CheckNewVersion(context.Context, string, version.Channel) (bool, *version.Release, error) {
	release := s.releases[0]
	s.releases = s.releases[1:]
	return true, release, nil
}

func TestCheckUpdateAvailableShowsTheEditedNotesOfTheSameRelease(t *testing.T) {
	edited := "Highlights and a fixed upgrade step"
	svc := NewService(zerolog.Nop(), true, "v1.0.0", "qui-test", version.ChannelStable)
	svc.releaseChecker = &releaseSequence{releases: []*version.Release{
		{TagName: "v1.1.0", Body: new("Highlights")},
		{TagName: "v1.1.0", Body: new(edited)},
	}}

	for range 2 {
		_, err := svc.CheckUpdateAvailable(t.Context())
		require.NoError(t, err)
	}

	require.Equal(t, edited, *svc.GetLatestRelease(t.Context()).Body)
}

type checkResult struct {
	newer   bool
	release *version.Release
	err     error
}

type scriptedChecker struct {
	results []checkResult
}

func (s *scriptedChecker) CheckNewVersion(context.Context, string, version.Channel) (bool, *version.Release, error) {
	result := s.results[0]
	s.results = s.results[1:]
	return result.newer, result.release, result.err
}

func TestLastCheckTellsANewerReleaseNoneAndNoCheckApart(t *testing.T) {
	newer := &version.Release{TagName: "v1.1.0"}
	failed := checkResult{err: errors.New("release server unreachable")}
	none := checkResult{}
	found := checkResult{newer: true, release: newer}

	tests := []struct {
		name        string
		results     []checkResult
		wantRelease *version.Release
		wantChecked bool
	}{
		{name: "no check ran", results: nil},
		{name: "the only check failed", results: []checkResult{failed}},
		{name: "a check found no newer release", results: []checkResult{none}, wantChecked: true},
		{name: "a check found a newer release", results: []checkResult{found}, wantRelease: newer, wantChecked: true},
		{name: "a failed check keeps the newer release", results: []checkResult{found, failed}, wantRelease: newer, wantChecked: true},
		{name: "a failed check keeps no newer release", results: []checkResult{none, failed}, wantChecked: true},
		{name: "a newer release replaces none", results: []checkResult{none, found}, wantRelease: newer, wantChecked: true},
		{name: "none replaces a newer release", results: []checkResult{found, none}, wantChecked: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := NewService(zerolog.Nop(), true, "v1.0.0", "qui-test", version.ChannelStable)
			svc.releaseChecker = &scriptedChecker{results: tt.results}

			for range tt.results {
				svc.CheckUpdates(t.Context())
			}

			release, checked := svc.LastCheck(t.Context())
			require.Equal(t, tt.wantRelease, release)
			require.Equal(t, tt.wantChecked, checked)
		})
	}
}

func TestLastCheckForgetsTheCheckWhenChecksTurnOff(t *testing.T) {
	svc := NewService(zerolog.Nop(), true, "v1.0.0", "qui-test", version.ChannelStable)
	svc.releaseChecker = &scriptedChecker{results: []checkResult{{}}}
	svc.CheckUpdates(t.Context())

	svc.SetEnabled(false)

	release, checked := svc.LastCheck(t.Context())
	require.Nil(t, release)
	require.False(t, checked)
}

type checkerThatTurnsChecksOff struct {
	svc *Service
}

func (c checkerThatTurnsChecksOff) CheckNewVersion(context.Context, string, version.Channel) (bool, *version.Release, error) {
	c.svc.SetEnabled(false)
	return true, &version.Release{TagName: "v1.1.0"}, nil
}

func TestLastCheckIgnoresACheckThatEndsAfterChecksTurnOff(t *testing.T) {
	svc := NewService(zerolog.Nop(), true, "v1.0.0", "qui-test", version.ChannelStable)
	svc.releaseChecker = checkerThatTurnsChecksOff{svc: svc}

	svc.CheckUpdates(t.Context())

	release, checked := svc.LastCheck(t.Context())
	require.Nil(t, release)
	require.False(t, checked)
}

func TestLastCheckReportsNoCheckOnADevelopmentBuild(t *testing.T) {
	svc := NewService(zerolog.Nop(), true, "pr-4870", "qui-test", version.ChannelStable)
	svc.releaseChecker = &scriptedChecker{results: []checkResult{{}}}

	svc.CheckUpdates(t.Context())

	release, checked := svc.LastCheck(t.Context())
	require.Nil(t, release)
	require.False(t, checked)
}
