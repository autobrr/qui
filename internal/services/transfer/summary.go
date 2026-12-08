// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"fmt"
	"slices"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
)

type Summary struct {
	Preview
	Free          int64
	FreeKnown     bool
	NoFileAccess  bool
	Hints         []Hint
	NewCategories []string
}

func (s *Service) Summary(ctx context.Context, req Request) (*Summary, error) {
	preview, err := s.Preview(ctx, req)
	if err != nil {
		return nil, err
	}
	source, err := s.instance(ctx, req.SourceInstanceID)
	if err != nil {
		return nil, err
	}
	target, err := s.instance(ctx, req.TargetInstanceID)
	if err != nil {
		return nil, err
	}
	targetFiles, err := s.deps.Files.GetBackend(ctx, target.ID)
	if err != nil {
		return nil, fmt.Errorf("read the files of %s: %w", target.Name, err)
	}
	summary := &Summary{Preview: *preview, NoFileAccess: models.FilesystemAccessMode(target) == models.FilesystemModeNone}

	var saves []string
	for _, m := range preview.Members {
		if m.TargetInstanceID == target.ID {
			saves = append(saves, m.Placement.SavePath)
		}
	}
	if summary.NewCategories, err = s.newCategories(ctx, target, preview.Members); err != nil {
		return nil, err
	}
	d := pathsOf(target, targetFiles, saves[0])
	summary.Free, summary.FreeKnown = s.freeAt(ctx, target, targetFiles, d, topFolder(d, saves))

	if preview.Way == WayBitTorrent {
		for _, inst := range s.onTCPAndUTP(ctx, source, target) {
			summary.Hints = append(summary.Hints, Hint{Kind: HintTCPAndUTP, InstanceID: inst.ID})
		}
	}
	return summary, nil
}

func (s *Service) newCategories(ctx context.Context, target *models.Instance, members []Member) ([]string, error) {
	var named []string
	for _, m := range members {
		if m.TargetInstanceID == target.ID && m.Placement.Category != "" && !slices.Contains(named, m.Placement.Category) {
			named = append(named, m.Placement.Category)
		}
	}
	if len(named) == 0 {
		return nil, nil
	}
	categories, err := s.deps.Sync.GetCategories(ctx, target.ID)
	if err != nil {
		return nil, fmt.Errorf("read the categories of %s: %w", target.Name, err)
	}
	named = slices.DeleteFunc(named, func(name string) bool {
		_, ok := categories[name]
		return ok
	})
	slices.Sort(named)
	return named, nil
}

func (s *Service) freeAt(ctx context.Context, target *models.Instance, targetFiles fsops.Backend, d fsops.PathDialect, dir string) (free int64, known bool) {
	if models.FilesystemAccessMode(target) == models.FilesystemModeNone {
		free, known, _ = s.clientFreeSpace(ctx, target, d, dir)
		return free, known
	}
	for {
		if stat, err := targetFiles.Statfs(ctx, dir); err == nil {
			return stat.BytesAvailable, true
		}
		parent := d.Dir(dir)
		if parent == dir {
			return 0, false
		}
		dir = parent
	}
}
