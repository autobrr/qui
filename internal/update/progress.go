// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package update

import (
	"io"
	"sync"
)

type Stage string

const (
	StageIdle        Stage = "idle"
	StageChecking    Stage = "checking"
	StageDownloading Stage = "downloading"
	StageInstalling  Stage = "installing"
)

type Progress struct {
	Stage         Stage `json:"stage"`
	ReceivedBytes int64 `json:"receivedBytes"`
	TotalBytes    int64 `json:"totalBytes"`
}

type progressTracker struct {
	mu      sync.Mutex
	current Progress
}

func (p *progressTracker) enter(stage Stage, totalBytes int64) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.current = Progress{Stage: stage, TotalBytes: totalBytes}
}

func (p *progressTracker) receive(n int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.current.ReceivedBytes += int64(n)
}

func (p *progressTracker) snapshot() Progress {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.current
}

type countingReader struct {
	io.Reader
	progress *progressTracker
}

func (r countingReader) Read(b []byte) (int, error) {
	n, err := r.Reader.Read(b)
	r.progress.receive(n)
	return n, err
}
