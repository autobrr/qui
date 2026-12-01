// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/domain"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
)

const gazelleKeyCheckTimeout = 15 * time.Second

func (s *Service) newGazelleClient(site gazellemusic.Site, key string) *gazellemusic.Client {
	return gazellemusic.NewClient(site, key, s.gazelleSlots, s.gazelleRoute(site))
}

func (s *Service) buildGazelleClientSet(ctx context.Context, settings *models.CrossSeedAutomationSettings) (*gazelleClientSet, error) {
	out := &gazelleClientSet{byHost: map[string]*gazellemusic.Client{}, keyErrs: map[string]error{}}
	if s == nil {
		return out, nil
	}
	out.keyGens = s.gazelleKeyGensNow()
	if settings == nil {
		loaded, err := s.GetAutomationSettings(ctx)
		if err != nil {
			return out, err
		}
		if loaded == nil {
			loaded = models.DefaultCrossSeedAutomationSettings()
		}
		settings = loaded
	}
	if !settings.GazelleEnabled {
		out.off = true
		return out, nil
	}

	keys := models.GazelleAPIKeys{Keys: map[string]string{}}
	if s.automationStore == nil {
		for _, site := range gazellemusic.Sites() {
			if key := strings.TrimSpace(settings.GazelleAPIKey(site.SettingsName)); key != "" && !domain.IsRedactedString(key) {
				keys.Keys[site.SettingsName] = key
			}
		}
	} else {
		stored, err := s.automationStore.GetDecryptedGazelleAPIKeys(ctx)
		if err != nil {
			return out, err
		}
		keys = stored
	}

	for _, site := range gazellemusic.Sites() {
		if err := keys.Errs[site.SettingsName]; err != nil {
			out.keyErrs[site.Host] = err
			continue
		}
		key := strings.TrimSpace(keys.Keys[site.SettingsName])
		if key == "" {
			continue
		}
		out.byHost[site.Host] = s.newGazelleClient(site, key)
	}
	return out, nil
}

func (s *Service) CheckGazelleKeys(ctx context.Context, settings *models.CrossSeedAutomationSettings) (warning string, passed []string, err error) {
	if !settings.GazelleEnabled {
		return "", nil, nil
	}
	var warnings []string
	for _, site := range gazellemusic.Sites() {
		key := settings.GazelleAPIKey(site.SettingsName)
		if key == "" || domain.IsRedactedString(key) {
			continue
		}
		client := s.newGazelleClient(site, key)
		checkCtx, cancel := context.WithTimeout(ctx, gazelleKeyCheckTimeout)
		err := client.CheckKey(checkCtx)
		cancel()
		if errors.Is(err, gazellemusic.ErrAccessDenied) {
			return "", nil, fmt.Errorf("%s %w", client.SourceFlag(), err)
		}
		if err != nil {
			log.Warn().Err(err).Str("host", site.Host).Msg("Could not check the Gazelle API key")
			warnings = append(warnings, fmt.Sprintf("qui could not check the %s API key. The log has the details.", client.SourceFlag()))
			continue
		}
		passed = append(passed, site.Host)
	}
	return strings.Join(warnings, "; "), passed, nil
}

func (s *Service) GazelleKeysSaved(settings *models.CrossSeedAutomationSettings, checked []string) {
	if settings == nil {
		return
	}
	s.gazelleNoticeMu.Lock()
	defer s.gazelleNoticeMu.Unlock()
	for _, site := range gazellemusic.Sites() {
		key := strings.TrimSpace(settings.GazelleAPIKey(site.SettingsName))
		if !settings.GazelleEnabled || key == "" || !domain.IsRedactedString(key) {
			if s.gazelleKeyGens == nil {
				s.gazelleKeyGens = map[string]uint64{}
			}
			s.gazelleKeyGens[site.Host]++
		}
		if !settings.GazelleEnabled || key == "" || slices.Contains(checked, site.Host) {
			s.systemNotices.Close(keyRejectedNotice(site))
		}
	}
}
