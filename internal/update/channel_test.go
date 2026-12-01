// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package update

import (
	"context"
	"testing"

	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/pkg/version"
)

type channelMirror struct {
	asked []version.Channel
}

func (m *channelMirror) CheckNewVersion(_ context.Context, _ string, channel version.Channel) (bool, *version.Release, error) {
	m.asked = append(m.asked, channel)
	if channel == version.ChannelNightly {
		return true, &version.Release{TagName: "v1.38.0-nightly.20261201"}, nil
	}
	return false, nil, nil
}

func TestTheUpdateCheckAsksForTheChosenChannel(t *testing.T) {
	mirror := &channelMirror{}
	svc := NewService(zerolog.Nop(), true, "v1.37.2", "qui-test", version.ChannelStable)
	svc.releaseChecker = mirror

	release, err := svc.CheckUpdateAvailable(t.Context())
	require.NoError(t, err)
	require.Nil(t, release)

	svc.SetChannel(version.ChannelNightly)
	release, err = svc.CheckUpdateAvailable(t.Context())
	require.NoError(t, err)
	require.Equal(t, "v1.38.0-nightly.20261201", release.TagName)

	require.Equal(t, []version.Channel{version.ChannelStable, version.ChannelNightly}, mirror.asked)
}

func TestAChannelChangeDropsTheUpdateOfTheOtherChannel(t *testing.T) {
	svc := NewService(zerolog.Nop(), true, "v1.37.2", "qui-test", version.ChannelNightly)
	svc.releaseChecker = &channelMirror{}
	_, err := svc.CheckUpdateAvailable(t.Context())
	require.NoError(t, err)

	svc.SetChannel(version.ChannelStable)

	release, checked := svc.LastCheck(t.Context())
	require.Nil(t, release)
	require.False(t, checked)
}

func stableChannel() version.Channel { return version.ChannelStable }

func nightlyChannel() version.Channel { return version.ChannelNightly }

func nightlyRelease(t *testing.T, f installFixture) {
	t.Helper()
	release := signedRelease(t, f.key, 4, "1.33.0-nightly.20261201", []byte("qui nightly"))
	release.prerelease = true
	f.source.releases = append([]fakeRelease{release}, f.source.releases...)
}

func TestInstallTakesANightlyOnTheNightlyChannel(t *testing.T) {
	f := newInstallFixture(t)
	nightlyRelease(t, f)
	f.updater.config.Channel = nightlyChannel

	result, err := f.updater.Install(t.Context(), "v1.33.0-nightly.20261201")
	require.NoError(t, err)
	require.Equal(t, "1.33.0-nightly.20261201", result.Version)
	requireFile(t, f.binary, "qui nightly")
}

func TestInstallRefusesANightlyOnTheStableChannel(t *testing.T) {
	f := newInstallFixture(t)
	nightlyRelease(t, f)

	_, err := f.updater.Install(t.Context(), "v1.33.0-nightly.20261201")
	require.ErrorIs(t, err, ErrStableChannel)
	requireUnchanged(t, f)
}

func TestANightlyBuildCanSelfUpdate(t *testing.T) {
	require.True(t, Measure(zerolog.Nop(), false, "v1.38.0-nightly.20261201").ReleaseVersion)
	require.True(t, Measure(zerolog.Nop(), false, "1.37.2").ReleaseVersion)
	require.False(t, Measure(zerolog.Nop(), false, "1.38.0-rc.1").ReleaseVersion)
	require.False(t, Measure(zerolog.Nop(), false, "0.0.0-dev").ReleaseVersion)
}
