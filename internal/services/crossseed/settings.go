// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"sync"
	"sync/atomic"

	"golang.org/x/sync/singleflight"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
)

type SearchSettingsPatch struct {
	InstanceIDSet          bool
	InstanceID             *int
	InstanceIDs            *[]int
	Categories             *[]string
	Tags                   *[]string
	ExcludeCategories      *[]string
	ExcludeTags            *[]string
	SitePick               *models.SitePick
	IntervalSeconds        *int
	CooldownMinutes        *int
	MaxAddedAgeDays        *int
	SkipIndividualEpisodes *bool
	ScheduleEnabled        *bool
	ScheduleIntervalHours  *int
	ScheduleMaxSearches    *int
	ScheduleMaxAgeDays     *int
}

type automationSettingsReader struct {
	settingsSource         settingsSource
	automationSettings     atomic.Pointer[models.CrossSeedAutomationSettings]
	automationSettingsLoad singleflight.Group
	settingsMu             sync.Mutex
}

func (s *automationSettingsReader) GetAutomationSettings(ctx context.Context) (*models.CrossSeedAutomationSettings, error) {
	if ctx == nil {
		ctx = context.Background()
	} else {
		ctx = context.WithoutCancel(ctx)
	}

	ctx, cancel := context.WithTimeout(ctx, automationSettingsQueryTimeout)
	defer cancel()

	settings, err := s.settingsSource.GetSettings(ctx)
	if err != nil {
		return nil, fmt.Errorf("load automation settings: %w", err)
	}

	if settings == nil {
		settings = models.DefaultCrossSeedAutomationSettings()
	}

	return settings, nil
}

func (s *automationSettingsReader) savedAutomationSettings(ctx context.Context) (*models.CrossSeedAutomationSettings, error) {
	if settings := s.automationSettings.Load(); settings != nil {
		return settings, nil
	}
	load := s.automationSettingsLoad.DoChan("", func() (any, error) {
		s.settingsMu.Lock()
		defer s.settingsMu.Unlock()
		if settings := s.automationSettings.Load(); settings != nil {
			return settings, nil
		}
		settings, err := s.GetAutomationSettings(ctx)
		if err != nil {
			return nil, err
		}
		s.automationSettings.Store(settings)
		return settings, nil
	})
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case result := <-load:
		if result.Err != nil {
			return nil, result.Err
		}
		settings, _ := result.Val.(*models.CrossSeedAutomationSettings)
		return settings, nil
	}
}

func (s *Service) ListBlocklist(ctx context.Context, instanceID int) ([]*models.CrossSeedBlocklistEntry, error) {
	if s.blocklistStore == nil {
		return nil, errors.New("blocklist store unavailable")
	}
	return s.blocklistStore.List(ctx, instanceID)
}

func (s *Service) UpsertBlocklistEntry(ctx context.Context, instanceID int, hash infohash.Hash, note, name string) (*models.CrossSeedBlocklistEntry, error) {
	if s.blocklistStore == nil {
		return nil, errors.New("blocklist store unavailable")
	}
	return s.blocklistStore.Upsert(ctx, instanceID, hash, note, s.blockedTorrent(ctx, instanceID, hash, name))
}

type torrentLabels interface {
	TorrentLabel(ctx context.Context, instanceID int, hash infohash.Hash) qbittorrent.TorrentLabel
}

func (s *Service) blockedTorrent(ctx context.Context, instanceID int, hash infohash.Hash, name string) models.BlockedTorrent {
	label := s.torrentLabels.TorrentLabel(ctx, instanceID, hash)
	return models.BlockedTorrent{Name: cmp.Or(label.Name, name), Tracker: label.TrackerDomain}
}

func (s *Service) DeleteBlocklistEntry(ctx context.Context, instanceID int, infoHash infohash.Hash) error {
	if s.blocklistStore == nil {
		return errors.New("blocklist store unavailable")
	}
	if err := s.blocklistStore.Delete(ctx, instanceID, infoHash); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrBlocklistEntryNotFound
		}
		return err
	}
	return nil
}

func (s *Service) UpdateAutomationSettings(ctx context.Context, settings *models.CrossSeedAutomationSettings) (*models.CrossSeedAutomationSettings, error) {
	if settings == nil {
		return nil, errors.New("settings cannot be nil")
	}

	s.validateAndNormalizeSettings(settings)

	if s.automationStore == nil {
		return nil, errors.New("automation storage not configured")
	}

	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	previous, previousErr := s.GetAutomationSettings(ctx)
	updated, err := s.automationStore.UpsertSettings(ctx, settings)
	if err != nil {
		s.automationSettings.Store(nil)
		return nil, fmt.Errorf("persist automation settings: %w", err)
	}
	s.automationSettings.Store(updated)
	if previousErr != nil || !slices.EqualFunc(previous.CategoryMappingRules, updated.CategoryMappingRules, func(a, b models.CategoryMappingRule) bool {
		return a.ContentType == b.ContentType && slices.Equal(a.Categories, b.Categories)
	}) {
		s.forgetLocalReads()
	}

	s.signalAutomationWake()
	s.partialPool.wake(partialPoolWake{})

	return updated, nil
}

func (s *Service) validateAndNormalizeSettings(settings *models.CrossSeedAutomationSettings) {
	if settings.RunIntervalMinutes <= 0 {
		settings.RunIntervalMinutes = 120
	} else if settings.RunIntervalMinutes < 30 {
		settings.RunIntervalMinutes = 30
	}
	if settings.MaxResultsPerRun <= 0 {
		settings.MaxResultsPerRun = 50
	}
}

func (s *Service) normalizeSearchSettings(settings *models.CrossSeedSearchSettings) {
	if settings == nil {
		return
	}
	settings.Categories = normalizeStringSlice(settings.Categories)
	settings.Tags = normalizeStringSlice(settings.Tags)
	settings.ExcludeCategories = normalizeStringSlice(settings.ExcludeCategories)
	settings.ExcludeTags = normalizeStringSlice(settings.ExcludeTags)
	settings.SitePick = settings.Clean()
	if !redOpsOnlyPick(settings.SitePick) {
		settings.IntervalSeconds = max(settings.IntervalSeconds, minSearchIntervalSecondsTorznab)
	}
	settings.CooldownMinutes = max(settings.CooldownMinutes, minSearchCooldownMinutes)
	settings.MaxAddedAgeDays = max(settings.MaxAddedAgeDays, 0)
	settings.ScheduleIntervalHours = min(max(settings.ScheduleIntervalHours, 1), maxScheduleIntervalHours)
	settings.ScheduleMaxSearches = max(settings.ScheduleMaxSearches, 1)
	settings.ScheduleMaxAgeDays = min(max(settings.ScheduleMaxAgeDays, 1), maxScheduleMaxAgeDays)
}

func (s *Service) GetSearchSettings(ctx context.Context) (*models.CrossSeedSearchSettings, error) {
	settings, err := s.savedSearchSettings(ctx)
	if err != nil {
		return nil, err
	}
	return s.visibleSearchSettings(settings), nil
}

func settingsQueryContext(ctx context.Context) (context.Context, context.CancelFunc) {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithTimeout(context.WithoutCancel(ctx), automationSettingsQueryTimeout)
}

func (s *Service) savedSearchSettings(ctx context.Context) (*models.CrossSeedSearchSettings, error) {
	ctx, cancel := settingsQueryContext(ctx)
	defer cancel()

	settings, err := s.loadSearchSettings(ctx)
	if err != nil {
		return nil, err
	}
	known, err := s.knownInstances(ctx, settings.InstanceIDs)
	if err != nil {
		return nil, err
	}
	settings.SelectInstances(known)
	return settings, nil
}

func (s *Service) loadSearchSettings(ctx context.Context) (*models.CrossSeedSearchSettings, error) {
	ctx, cancel := settingsQueryContext(ctx)
	defer cancel()

	if s.automationStore == nil {
		settings := models.DefaultCrossSeedSearchSettings()
		s.normalizeSearchSettings(settings)
		return settings, nil
	}

	settings, err := s.automationStore.GetSearchSettings(ctx)
	if err != nil {
		return nil, fmt.Errorf("load search settings: %w", err)
	}
	if settings == nil {
		settings = models.DefaultCrossSeedSearchSettings()
	}

	s.normalizeSearchSettings(settings)
	return settings, nil
}

func (s *Service) PatchSearchSettings(ctx context.Context, patch SearchSettingsPatch) (*models.CrossSeedSearchSettings, error) {
	ctx, cancel := settingsQueryContext(ctx)
	defer cancel()

	if s.automationStore == nil {
		return nil, errors.New("automation storage not configured")
	}

	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings, err := s.savedSearchSettings(ctx)
	if err != nil {
		return nil, err
	}
	selection, err := patch.selection(settings)
	if err != nil {
		return nil, err
	}

	selected := settings.InstanceIDs
	turnedOn := patch.ScheduleEnabled != nil && *patch.ScheduleEnabled && !settings.ScheduleEnabled
	patch.apply(settings)

	s.normalizeSearchSettings(settings)

	if err := s.refuseUnknownInstances(ctx, selection, settings.InstanceIDs); err != nil {
		return nil, err
	}
	settings.SelectInstances(selection)
	if turnedOn && len(selection) == 0 && s.MultiInstanceLibraryScan() {
		return nil, fmt.Errorf("%w: select at least one instance before you turn on the schedule", ErrInvalidRequest)
	}

	if turnedOn {
		if err := s.forgetLastScheduledStart(ctx); err != nil {
			return nil, err
		}
	}
	saved, err := s.automationStore.UpsertSearchSettings(ctx, settings)
	if err != nil {
		return nil, err
	}
	s.forgetDeselectedOutages(ctx, selected, selection)
	s.librarySettingsSaved()
	return s.visibleSearchSettings(saved), nil
}

func (patch SearchSettingsPatch) apply(settings *models.CrossSeedSearchSettings) {
	if patch.Categories != nil {
		settings.Categories = append([]string(nil), *patch.Categories...)
	}
	if patch.Tags != nil {
		settings.Tags = append([]string(nil), *patch.Tags...)
	}
	if patch.SitePick != nil {
		settings.SitePick = patch.SitePick.Clean()
	}
	if patch.IntervalSeconds != nil {
		settings.IntervalSeconds = *patch.IntervalSeconds
	}
	if patch.CooldownMinutes != nil {
		settings.CooldownMinutes = *patch.CooldownMinutes
	}
	if patch.ExcludeCategories != nil {
		settings.ExcludeCategories = slices.Clone(*patch.ExcludeCategories)
	}
	if patch.ExcludeTags != nil {
		settings.ExcludeTags = slices.Clone(*patch.ExcludeTags)
	}
	if patch.MaxAddedAgeDays != nil {
		settings.MaxAddedAgeDays = *patch.MaxAddedAgeDays
	}
	if patch.SkipIndividualEpisodes != nil {
		settings.SkipIndividualEpisodes = *patch.SkipIndividualEpisodes
	}
	if patch.ScheduleEnabled != nil {
		settings.ScheduleEnabled = *patch.ScheduleEnabled
	}
	if patch.ScheduleIntervalHours != nil {
		settings.ScheduleIntervalHours = *patch.ScheduleIntervalHours
	}
	if patch.ScheduleMaxSearches != nil {
		settings.ScheduleMaxSearches = *patch.ScheduleMaxSearches
	}
	if patch.ScheduleMaxAgeDays != nil {
		settings.ScheduleMaxAgeDays = *patch.ScheduleMaxAgeDays
	}
}
