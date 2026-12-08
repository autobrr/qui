// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
)

var ErrInvalidDefaults = errors.New("invalid Transfer defaults")

type Defaults struct {
	TargetInstanceID int
	Placement        PlacementRequest
	LeaveCrossSeeds  bool
	After            After
	LeaveStopped     bool
	Way              string
}

func FactoryDefaults() Defaults {
	return Defaults{
		Placement: PlacementRequest{Category: FromSource(), Tags: []string{}, TagsFromSource: true},
		After:     AfterRemoveWithFiles,
		Way:       "auto",
	}
}

func (d Defaults) validate() error {
	if !slices.Contains(Afters, d.After) {
		return fmt.Errorf("%w: unknown choice for after the transfer: %q", ErrInvalidDefaults, d.After)
	}
	if _, ok := ForcedWays[d.Way]; !ok || d.Way == "" {
		return fmt.Errorf("%w: way must be auto, copy, or bittorrent", ErrInvalidDefaults)
	}
	if leavesFolder(d.Placement.Category.value) {
		return fmt.Errorf("%w: the category %q leaves the save path", ErrInvalidDefaults, d.Placement.Category.value)
	}
	return nil
}

func (s *Store) Defaults(ctx context.Context) (Defaults, error) {
	var (
		d                                      Defaults
		target                                 sql.NullInt64
		savePath, category, tags, after        string
		savePathFromSource, categoryFromSource bool
	)
	err := s.db.QueryRowContext(ctx, `SELECT target_instance_id, save_path, save_path_from_source, category, category_from_source,
			tags, tags_from_source, after_transfer, leave_stopped, way, leave_cross_seeds
		FROM transfer_defaults WHERE id = 1`).
		Scan(&target, &savePath, &savePathFromSource, &category, &categoryFromSource,
			&tags, &d.Placement.TagsFromSource, &after, &d.LeaveStopped, &d.Way, &d.LeaveCrossSeeds)
	if errors.Is(err, sql.ErrNoRows) {
		return FactoryDefaults(), nil
	}
	if err != nil {
		return Defaults{}, fmt.Errorf("read transfer defaults: %w", err)
	}
	d.TargetInstanceID = int(target.Int64)
	d.After = After(after)
	if d.Placement.SavePath, err = ParseSavePath(savePath, savePathFromSource); err != nil {
		return Defaults{}, fmt.Errorf("read transfer defaults: %w", err)
	}
	if d.Placement.Category, err = ParseCategory(category, categoryFromSource); err != nil {
		return Defaults{}, fmt.Errorf("read transfer defaults: %w", err)
	}
	if err := json.Unmarshal([]byte(tags), &d.Placement.Tags); err != nil {
		return Defaults{}, fmt.Errorf("read transfer defaults: %w", err)
	}
	return d, nil
}

func (s *Store) SaveDefaults(ctx context.Context, d Defaults) error {
	if err := d.validate(); err != nil {
		return err
	}
	tags, err := json.Marshal(nonNil(d.Placement.Tags))
	if err != nil {
		return fmt.Errorf("save transfer defaults: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO transfer_defaults (id, target_instance_id, save_path, save_path_from_source, category, category_from_source,
			tags, tags_from_source, after_transfer, leave_stopped, way, leave_cross_seeds)
		VALUES (1, (SELECT id FROM instances WHERE id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			target_instance_id = excluded.target_instance_id,
			save_path = excluded.save_path,
			save_path_from_source = excluded.save_path_from_source,
			category = excluded.category,
			category_from_source = excluded.category_from_source,
			tags = excluded.tags,
			tags_from_source = excluded.tags_from_source,
			after_transfer = excluded.after_transfer,
			leave_stopped = excluded.leave_stopped,
			way = excluded.way,
			leave_cross_seeds = excluded.leave_cross_seeds`,
		d.TargetInstanceID, d.Placement.SavePath.value, d.Placement.SavePath.fromSource, d.Placement.Category.value, d.Placement.Category.fromSource,
		string(tags), d.Placement.TagsFromSource, string(d.After), d.LeaveStopped, d.Way, d.LeaveCrossSeeds); err != nil {
		return fmt.Errorf("save transfer defaults: %w", err)
	}
	return nil
}

func nonNil(tags []string) []string {
	if tags == nil {
		return []string{}
	}
	return tags
}
