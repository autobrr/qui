// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/systemnotice"
)

type outageAlerts map[int]models.LibraryScanOutageAlert

func (alerts outageAlerts) knows(instanceID, unavailableInstanceID int) bool {
	alert, found := alerts[instanceID]
	return found && alert.UnavailableInstanceID == unavailableInstanceID
}

func (s *Service) updateOutageAlerts(ctx context.Context, update func(alerts outageAlerts)) {
	s.outageAlertsMu.Lock()
	defer s.outageAlertsMu.Unlock()
	saved, err := s.automationStore.LibraryScanOutageAlerts(ctx)
	if err != nil {
		log.Warn().Err(err).Msg("[CROSSSEED-SEARCH] Failed to load the outages that qui sent an alert for")
		saved = map[int]models.LibraryScanOutageAlert{}
	}
	alerts := maps.Clone(saved)
	update(alerts)
	if maps.Equal(saved, alerts) {
		return
	}
	if err := s.automationStore.SaveLibraryScanOutageAlerts(ctx, alerts); err != nil {
		log.Warn().Err(err).Msg("[CROSSSEED-SEARCH] Failed to save the outages that qui sent an alert for")
	}
}

func (s *Service) forgetDeselectedOutages(ctx context.Context, before, after []int) {
	if !s.MultiInstanceLibraryScan() {
		return
	}
	s.updateOutageAlerts(ctx, func(alerts outageAlerts) {
		maps.DeleteFunc(alerts, func(id int, _ models.LibraryScanOutageAlert) bool {
			return !slices.Contains(before, id) || !slices.Contains(after, id)
		})
	})
}

func (source *searchSource) lostInstance() (id int, lost bool) {
	return source.status.UnavailableInstanceID, source.blocked && !source.turnedOff
}

func (s *Service) settleOutageAlerts(ctx context.Context, state *searchRunState) {
	if !s.MultiInstanceLibraryScan() || s.automationStore == nil {
		return
	}
	scheduled := state.opts.Kind == models.CrossSeedSearchRunKindScheduled
	s.updateOutageAlerts(ctx, func(alerts outageAlerts) {
		if !state.opts.combined() {
			if scheduled || slices.ContainsFunc(state.sources, func(source *searchSource) bool { return source.loaded }) {
				delete(alerts, state.opts.InstanceID)
			}
			return
		}
		for _, source := range state.sources {
			if source.loaded || !source.blocked {
				delete(alerts, source.instanceID)
			}
			unavailable, lost := source.lostInstance()
			if !lost {
				continue
			}
			known := alerts.knows(source.instanceID, unavailable)
			if !known {
				state.newOutages = append(state.newOutages, source.status.InstanceName)
			}
			alerts[source.instanceID] = models.LibraryScanOutageAlert{
				UnavailableInstanceID: unavailable,
				ScheduleBlocked:       known && !scheduled && alerts[source.instanceID].ScheduleBlocked,
			}
		}
	})
}

func (s *Service) scheduleOutagePush(ctx context.Context, refused *NoSearchSourceError) systemnotice.Push {
	if len(refused.outages) == 0 {
		return systemnotice.Push{}
	}
	newOutage, newlyBlocked := false, false
	s.updateOutageAlerts(ctx, func(alerts outageAlerts) {
		for instanceID, unavailable := range refused.outages {
			known := alerts.knows(instanceID, unavailable)
			newOutage = newOutage || !known
			newlyBlocked = newlyBlocked || !known || !alerts[instanceID].ScheduleBlocked
			alerts[instanceID] = models.LibraryScanOutageAlert{UnavailableInstanceID: unavailable, ScheduleBlocked: true}
		}
	})
	push := systemnotice.Push{When: systemnotice.PushNever}
	if newlyBlocked {
		push.When = systemnotice.PushAlways
	}
	if newOutage {
		push.Otherwise = new(scheduleFailedEvent(refused))
	}
	return push
}

func (source *searchSource) outageEffect() string {
	status := &source.status
	waiting := status.TotalTorrents - status.Processed
	switch {
	case status.State == models.SearchSourceUnavailable:
		return ". Its torrents wait for the next run"
	case waiting <= 0:
		return ""
	case waiting == 1:
		return fmt.Sprintf(". 1 of its %d torrents waits for the next run", status.TotalTorrents)
	default:
		return fmt.Sprintf(". %d of its %d torrents wait for the next run", waiting, status.TotalTorrents)
	}
}

func (state *searchRunState) onlyKnownOutages() bool {
	return len(state.outages) > 0 && *state.run.ErrorMessage == strings.Join(state.outages, "; ")
}

func sourceLine(source *models.SearchRunSource) string {
	var outcome string
	switch source.State {
	case models.SearchSourceNothingDue:
		return source.InstanceName + ": nothing due"
	case models.SearchSourceNoMatches:
		return source.InstanceName + ": no torrents match the filters"
	case models.SearchSourceDisabled:
		outcome = "turned off in qui"
	case models.SearchSourceUnavailable:
		outcome = "not searched"
	default:
		outcome = string(source.State)
	}
	if source.Processed > 0 {
		outcome += fmt.Sprintf(", %d of %d processed, %d added", source.Processed, source.TotalTorrents, source.CrossSeedsAdded)
	}
	if source.TorrentsFailed > 0 {
		outcome += fmt.Sprintf(", %d failed", source.TorrentsFailed)
	}
	if source.WaitingTorrents > 0 {
		outcome += fmt.Sprintf(", %d waiting", source.WaitingTorrents)
	}
	return source.InstanceName + ": " + outcome
}

func (state *searchRunState) combinedSummary() []string {
	run := state.run
	status, problem := string(run.Status), "Error"
	if run.Status == models.CrossSeedSearchRunStatusPartial {
		status, problem = "completed with warnings", "Warning"
	}
	lines := []string{fmt.Sprintf("Run: %d", run.ID), fmt.Sprintf("Kind: %s", run.Kind), "Status: " + status}
	if len(state.newOutages) > 0 {
		lines = append(lines, "New outage: "+strings.Join(state.newOutages, ", "))
	}
	lines = append(lines, fmt.Sprintf("Cross-seeds added: %d", run.CrossSeedsAdded))
	for i := range run.Sources {
		lines = append(lines, sourceLine(&run.Sources[i]))
	}
	if run.ErrorMessage != nil {
		lines = append(lines, problem+": "+*run.ErrorMessage)
	}
	lines = append(lines,
		fmt.Sprintf("Processed: %d/%d", run.Processed, run.TotalTorrents),
		fmt.Sprintf("Torrents with cross-seeds: %d", run.TorrentsWithCrossSeeds),
		fmt.Sprintf("Failed: %d", run.TorrentsFailed),
		fmt.Sprintf("Skipped: %d", run.TorrentsSkipped),
	)
	if run.Message != nil {
		lines = append(lines, "Message: "+*run.Message)
	}
	return lines
}
