// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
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

func (s *Service) knownInstances(ctx context.Context, ids []int) ([]int, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	stored, err := s.automationStore.InstanceIDs(ctx)
	if err != nil {
		return nil, fmt.Errorf("load instances: %w", err)
	}
	return slices.DeleteFunc(slices.Clone(ids), func(id int) bool { return !slices.Contains(stored, id) }), nil
}

func (s *Service) refuseUnknownInstances(ctx context.Context, selection, known []int) error {
	added := slices.DeleteFunc(slices.Clone(selection), func(id int) bool { return slices.Contains(known, id) })
	found, err := s.knownInstances(ctx, added)
	if err != nil {
		return err
	}
	for _, id := range added {
		if !slices.Contains(found, id) {
			return fmt.Errorf("%w: instance %d not found", ErrInvalidRequest, id)
		}
	}
	return nil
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
