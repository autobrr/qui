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
	moved, changed := false, false
	for _, p := range parts {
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
		changed = changed || !slices.Equal(tags, p.Placement.Tags)
		p.Placement.Category, p.Placement.Tags = category, tags
	}
	if !moved && !changed {
		return nil
	}
	placements := make([]Placement, len(parts))
	for _, p := range parts {
		if moved {
			p.Placement.AutoTMM = false
		}
		placements[p.position] = p.Placement
	}
	if err := j.svc.deps.Store.SavePlacements(ctx, j.rec.ID, placements); err != nil {
		return temporary("qui cannot save the category and tags of the Transfer: %v", err)
	}
	return nil
}
