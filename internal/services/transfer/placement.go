// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"slices"
)

func (j *job) onTarget(ctx context.Context, p *part) (bool, error) {
	if !j.reachedFor(stepAdd, p.Hash.String()) {
		return false, nil
	}
	on, err := j.svc.has(ctx, j.target.ID, p.Hash)
	if err != nil {
		return false, temporary("qui cannot read the torrents of %s: %v", j.target.Name, err)
	}
	return on, nil
}

func (j *job) readLabels(ctx context.Context, parts []*part) error {
	choices := j.rec.Options.Choices
	if choices == nil {
		return nil
	}
	before := make([]Placement, len(parts))
	moved := false
	for i, p := range parts {
		before[i] = p.Placement
		if p.TargetInstanceID != j.target.ID {
			continue
		}
		if on, err := j.onTarget(ctx, p); err != nil {
			return err
		} else if on {
			continue
		}
		category, tags := choices.Placement.categoryAndTagsOf(&p.src.torrent)
		if leavesFolder(category) {
			return permanent("%s", categoryLeaves(category, p.Name, j.target))
		}
		moved = moved || category != p.Placement.Category
		p.Placement.Category, p.Placement.Tags = category, tags
	}
	for i, p := range parts {
		if moved {
			p.Placement.AutoTMM = false
		}
		if p.Placement.Category == before[i].Category && slices.Equal(p.Placement.Tags, before[i].Tags) && p.Placement.AutoTMM == before[i].AutoTMM {
			continue
		}
		if err := j.svc.deps.Store.SavePlacement(ctx, j.rec.ID, p.position, p.Placement); err != nil {
			return temporary("qui cannot save the category and tags of %s: %v", p.Name, err)
		}
	}
	return nil
}
