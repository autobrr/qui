// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"sync"
	"sync/atomic"
)

type ScanStage string

const (
	ScanStageTorrents ScanStage = "torrents"
	ScanStageWalking  ScanStage = "walking"
	ScanStageChecking ScanStage = "checking"
	ScanStageSaving   ScanStage = "saving"
)

type ScanProgress struct {
	Stage        ScanStage "json:\"stage\" api:\"required,enum\" desc:\"`torrents` reads the torrents and their files from qBittorrent, `walking` lists the files under the scan paths, `checking` compares file identity and looks for abandoned directories, `saving` stores the preview.\""
	Torrents     int       "json:\"torrents\" api:\"required\" desc:\"Number of torrents read. Zero until the `torrents` stage ends.\""
	RootsDone    int       `json:"rootsDone" api:"required" desc:"Scan paths walked so far."`
	RootsTotal   int       "json:\"rootsTotal\" api:\"required\" desc:\"Scan paths to walk. Zero until the `walking` stage starts.\""
	FilesSeen    int64     `json:"filesSeen" api:"required" format:"int64" desc:"Files listed so far, directories not included."`
	OrphansFound int       `json:"orphansFound" api:"required" desc:"Orphan files found in the scan paths walked so far, before the checks and before abandoned directories are added."`
}

type scanProgress struct {
	mu        sync.Mutex
	state     ScanProgress
	filesSeen *atomic.Int64
	found     *atomic.Int64
}

func (p *scanProgress) setStage(stage ScanStage) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.state.Stage = stage
}

func (p *scanProgress) startWalk(torrents, roots int, keys *fileKeys) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.state.Stage = ScanStageWalking
	p.state.Torrents = torrents
	p.state.RootsTotal = roots
	p.filesSeen = &keys.walked
	p.found = &keys.found
}

func (p *scanProgress) rootDone(orphans int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.state.RootsDone++
	p.state.OrphansFound = orphans
	p.found.Store(0)
}

func (p *scanProgress) snapshot() ScanProgress {
	p.mu.Lock()
	defer p.mu.Unlock()
	state := p.state
	if p.filesSeen != nil {
		state.FilesSeen = p.filesSeen.Load()
	}
	if p.found != nil {
		state.OrphansFound += int(p.found.Load())
	}
	return state
}

func (s *Service) trackProgress(runID int64) (*scanProgress, func()) {
	progress := &scanProgress{state: ScanProgress{Stage: ScanStageTorrents}}
	s.cancelMu.Lock()
	s.progress[runID] = progress
	s.cancelMu.Unlock()
	return progress, func() {
		s.cancelMu.Lock()
		delete(s.progress, runID)
		s.cancelMu.Unlock()
	}
}

func (s *Service) ScanProgress(runID int64) (ScanProgress, bool) {
	s.cancelMu.Lock()
	progress, ok := s.progress[runID]
	s.cancelMu.Unlock()
	if !ok {
		return ScanProgress{}, false
	}
	return progress.snapshot(), true
}
