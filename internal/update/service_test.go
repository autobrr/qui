// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package update

import (
	"context"
	"sync"
	"testing"

	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/pkg/version"
)

func TestServiceSetEnabledDuringCheckUpdates(t *testing.T) {
	svc := NewService(zerolog.Nop(), false, "v1.0.0", "qui-test")
	svc.releaseChecker = nil

	var wg sync.WaitGroup
	wg.Go(func() { svc.SetEnabled(false) })
	wg.Go(func() { svc.CheckUpdates(t.Context()) })
	wg.Wait()
}

type releaseSequence struct {
	releases []*version.Release
}

func (s *releaseSequence) CheckNewVersion(context.Context, string) (bool, *version.Release, error) {
	release := s.releases[0]
	s.releases = s.releases[1:]
	return true, release, nil
}

func TestCheckUpdateAvailableShowsTheEditedNotesOfTheSameRelease(t *testing.T) {
	edited := "Highlights and a fixed upgrade step"
	svc := NewService(zerolog.Nop(), true, "v1.0.0", "qui-test")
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
