// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/autobrr/qui/internal/models"
)

func (s *Service) visibleSearchSettings(settings *models.CrossSeedSearchSettings) *models.CrossSeedSearchSettings {
	if !s.MultiInstanceLibraryScan() {
		settings.InstanceIDs = nil
	}
	return settings
}

func (s *Service) splitKnownInstances(ctx context.Context, ids []int) (known, unknown []int, err error) {
	for _, id := range ids {
		instance, err := s.instanceStore.Get(ctx, id)
		switch {
		case errors.Is(err, models.ErrInstanceNotFound) || err == nil && instance == nil:
			unknown = append(unknown, id)
		case err != nil:
			return nil, nil, fmt.Errorf("load instance %d: %w", id, err)
		default:
			known = append(known, id)
		}
	}
	return known, unknown, nil
}

func (patch SearchSettingsPatch) selection(saved *models.CrossSeedSearchSettings) ([]int, error) {
	var single, savedSingle, several []int
	if patch.InstanceID != nil {
		single = []int{*patch.InstanceID}
	}
	if saved.InstanceID != nil {
		savedSingle = []int{*saved.InstanceID}
	}
	if patch.InstanceIDs != nil {
		several = slices.Compact(slices.Sorted(slices.Values(*patch.InstanceIDs)))
	}
	picksSingle := patch.InstanceIDSet && !slices.Equal(single, savedSingle)
	picksSeveral := patch.InstanceIDs != nil && !slices.Equal(several, saved.InstanceIDs)
	switch {
	case picksSingle && picksSeveral && !slices.Equal(single, several):
		return nil, fmt.Errorf("%w: instanceId and instanceIds select different instances", ErrInvalidRequest)
	case picksSeveral:
		return several, nil
	case picksSingle:
		return single, nil
	default:
		return saved.InstanceIDs, nil
	}
}

func (s *Service) nameRunInstances(runs ...*models.CrossSeedSearchRun) {
	if !s.MultiInstanceLibraryScan() {
		return
	}
	for _, run := range runs {
		run.InstanceIDs = nil
		if run.InstanceID != 0 {
			run.InstanceIDs = []int{run.InstanceID}
		}
		for i := range run.Sources {
			run.InstanceIDs = append(run.InstanceIDs, run.Sources[i].InstanceID)
		}
	}
}

func (state *searchRunState) sourceNames() string {
	names := make([]string, 0, len(state.run.Sources))
	for i := range state.run.Sources {
		names = append(names, state.run.Sources[i].InstanceName)
	}
	return strings.Join(names, ", ")
}
