// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package backups

import "errors"

var ErrRestoreRunning = errors.New("a restore of this instance is already running")

type RestoreStage string

const (
	RestoreStagePlanning   RestoreStage = "planning"
	RestoreStageCategories RestoreStage = "categories"
	RestoreStageTags       RestoreStage = "tags"
	RestoreStageTorrents   RestoreStage = "torrents"
)

type RestoreProgress struct {
	RunID int64        `json:"runId"`
	Stage RestoreStage `json:"stage"`
	Done  int          `json:"done"`
	Total int          `json:"total"`
}

type restoreTracker struct {
	svc        *Service
	instanceID int
	progress   *RestoreProgress
}

func (s *Service) trackRestore(instanceID int, runID int64) (*restoreTracker, error) {
	s.progressMu.Lock()
	defer s.progressMu.Unlock()
	if _, running := s.restores[instanceID]; running {
		return nil, ErrRestoreRunning
	}
	t := &restoreTracker{svc: s, instanceID: instanceID, progress: &RestoreProgress{RunID: runID, Stage: RestoreStagePlanning}}
	s.restores[instanceID] = t.progress
	return t, nil
}

func (t *restoreTracker) planned(total int) {
	t.svc.progressMu.Lock()
	t.progress.Stage = RestoreStageCategories
	t.progress.Total = total
	t.svc.progressMu.Unlock()
}

func (t *restoreTracker) enter(stage RestoreStage) {
	t.svc.progressMu.Lock()
	t.progress.Stage = stage
	t.svc.progressMu.Unlock()
}

func (t *restoreTracker) reached(done int) {
	t.svc.progressMu.Lock()
	t.progress.Done = done
	t.svc.progressMu.Unlock()
}

func (t *restoreTracker) stop() {
	t.svc.progressMu.Lock()
	delete(t.svc.restores, t.instanceID)
	t.svc.progressMu.Unlock()
}

func (s *Service) RestoreProgress(instanceID int) *RestoreProgress {
	s.progressMu.RLock()
	defer s.progressMu.RUnlock()
	p, ok := s.restores[instanceID]
	if !ok {
		return nil
	}
	copied := *p
	return &copied
}
