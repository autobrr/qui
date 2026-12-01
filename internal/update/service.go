// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package update

import (
	"context"
	"sync"
	"sync/atomic"
	"time"

	"github.com/autobrr/qui/pkg/version"

	"github.com/rs/zerolog"
)

const defaultCheckInterval = 2 * time.Hour

type releaseSource interface {
	CheckNewVersion(ctx context.Context, version string) (bool, *version.Release, error)
}

type Service struct {
	log            zerolog.Logger
	currentVersion string

	mu             sync.RWMutex
	releaseChecker releaseSource
	latestRelease  *version.Release
	lastChecked    time.Time
	lastTag        string
	isEnabled      atomic.Bool
}

func NewService(log zerolog.Logger, enabled bool, currentVersion, userAgent string) *Service {
	svc := &Service{
		log:            log.With().Str("component", "update").Logger(),
		currentVersion: currentVersion,
		releaseChecker: version.NewChecker("autobrr", "qui", userAgent),
	}
	svc.isEnabled.Store(enabled)
	return svc
}

func (s *Service) Start(ctx context.Context) {
	go func() {
		s.initialCheck(ctx)

		ticker := time.NewTicker(defaultCheckInterval)
		defer ticker.Stop()

		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.CheckUpdates(ctx)
			}
		}
	}()
}

func (s *Service) initialCheck(ctx context.Context) {
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()

	select {
	case <-ctx.Done():
		return
	case <-timer.C:
		s.CheckUpdates(ctx)
	}
}

func (s *Service) GetLatestRelease(_ context.Context) *version.Release {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.latestRelease
}

func (s *Service) LastCheck(_ context.Context) (*version.Release, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.latestRelease, !s.lastChecked.IsZero()
}

func (s *Service) CheckUpdates(ctx context.Context) {
	if !s.isEnabled.Load() {
		s.log.Trace().Msg("skipping update check - disabled in config")
		return
	}

	if _, err := s.CheckUpdateAvailable(ctx); err != nil {
		s.log.Error().Err(err).Msg("error checking new release")
	}
}

func (s *Service) CheckUpdateAvailable(ctx context.Context) (*version.Release, error) {
	if version.IsDevelop(s.currentVersion) {
		return nil, nil
	}

	s.log.Trace().Msg("checking for updates")

	newAvailable, release, err := s.releaseChecker.CheckNewVersion(ctx, s.currentVersion)
	if err != nil {
		return nil, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.isEnabled.Load() {
		return nil, nil
	}

	s.lastChecked = time.Now()
	if !newAvailable || release == nil {
		s.latestRelease = nil
		return nil, nil
	}

	s.latestRelease = release
	if s.lastTag == release.TagName {
		return release, nil
	}
	s.lastTag = release.TagName

	s.log.Info().Str("tag", release.TagName).Msg("new qui release detected")

	return release, nil
}

func (s *Service) SetEnabled(enabled bool) {
	s.isEnabled.Store(enabled)
	if !enabled {
		s.mu.Lock()
		s.latestRelease = nil
		s.lastTag = ""
		s.lastChecked = time.Time{}
		s.mu.Unlock()
	}
}
