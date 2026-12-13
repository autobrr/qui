// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json/v2"
	"errors"
	"slices"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/dbinterface"
)

type InstanceSelectionMode string

const (
	SelectAll    InstanceSelectionMode = "all"
	SelectOnly   InstanceSelectionMode = "only"
	SelectExcept InstanceSelectionMode = "except"
)

type InstanceReference struct {
	Key     string `json:"key" doc:"Stable instance key from 'GET /api/automations/global/instances'. Required."`
	Name    string `json:"name,omitempty" doc:"Instance name for display and import suggestions."`
	Missing bool   `json:"missing,omitzero" doc:"True when the referenced instance no longer exists."`
}

type InstanceSelection struct {
	Mode      InstanceSelectionMode `json:"mode" doc:"'all' includes new instances. 'only' includes just the listed instances. 'except' excludes the listed instances and includes new ones."`
	Instances []InstanceReference   `json:"instances" doc:"Required for 'only' and 'except'. Use each key once. An empty 'only' list selects nothing."`
}

func (s InstanceSelection) Restricted() bool { return s.Mode != "" && s.Mode != SelectAll }

func (s InstanceSelection) Includes(key string) bool {
	if !s.Restricted() {
		return true
	}
	if key == "" {
		return false
	}
	listed := slices.ContainsFunc(s.Instances, func(ref InstanceReference) bool { return ref.Key == key })
	return s.Mode == SelectOnly && listed || s.Mode == SelectExcept && !listed
}

func (s *InstanceSelection) UnmarshalJSON(data []byte) error {
	return s.decode(data, true)
}

func (s *InstanceSelection) decode(data []byte, strict bool) error {
	type selection InstanceSelection
	var decoded selection
	if err := json.Unmarshal(data, &decoded, json.RejectUnknownMembers(strict)); err != nil {
		return err
	}
	switch decoded.Mode {
	case SelectAll:
		if len(decoded.Instances) != 0 {
			return errors.New("instanceSelection: all cannot list instances")
		}
	case SelectOnly, SelectExcept:
		if decoded.Instances == nil {
			return errors.New("instanceSelection: provide an instances array")
		}
	default:
		return errors.New("instanceSelection: mode must be all, only or except")
	}
	seen := make(map[string]bool, len(decoded.Instances))
	for _, ref := range decoded.Instances {
		if ref.Key == "" || seen[ref.Key] {
			return errors.New("instanceSelection: give each instance key once")
		}
		seen[ref.Key] = true
	}
	*s = InstanceSelection(decoded)
	return nil
}

type storedSelection struct {
	ruleID    *int
	selection *InstanceSelection
}

func (s storedSelection) Scan(src any) error {
	var value sql.NullString
	if err := value.Scan(src); err != nil {
		return err
	}
	if !value.Valid {
		*s.selection = InstanceSelection{}
		return nil
	}
	if err := s.selection.decode([]byte(value.String), false); err != nil {
		log.Error().Int("ruleID", *s.ruleID).Msg("automations: cannot read instance selection, skipping rule")
		*s.selection = InstanceSelection{Mode: SelectOnly, Instances: []InstanceReference{}}
	}
	return nil
}

func (s InstanceSelection) Value() (driver.Value, error) {
	if !s.Restricted() {
		return nil, nil
	}
	data, err := json.Marshal(s)
	return string(data), err
}

var ErrSelectionChanged = errors.New("instance selection changed")

func (s InstanceSelection) checkSave(ctx context.Context, tx dbinterface.TxQuerier, enabled, writingSelection bool) error {
	query := "SELECT selection_key FROM instances WHERE selection_key IS NOT NULL ORDER BY id"
	if writingSelection && dbinterface.DialectOf(tx) == "postgres" {
		query += " FOR SHARE"
	}
	rows, err := tx.QueryContext(ctx, query)
	if err != nil {
		return err
	}
	defer rows.Close()
	current := make(map[string]bool)
	selected := false
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return err
		}
		current[key] = true
		selected = selected || s.Includes(key)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if enabled && !selected {
		return ErrSelectionChanged
	}
	for _, ref := range s.Instances {
		if current[ref.Key] == ref.Missing {
			return ErrSelectionChanged
		}
	}
	return nil
}

func rememberDeletedInstance(ctx context.Context, tx dbinterface.TxQuerier, id int) error {
	query := `SELECT a.id, a.instance_selection, i.selection_key, n.value
		FROM automations a
		JOIN instances i ON i.id = ?
		JOIN string_pool n ON n.id = i.name_id
		WHERE (a.instance_selection IS NOT NULL OR a.instance_id = i.id) AND i.selection_key IS NOT NULL
		ORDER BY a.id`
	if dbinterface.DialectOf(tx) == "postgres" {
		if _, err := tx.ExecContext(ctx, "SELECT id FROM instances WHERE id = ? FOR NO KEY UPDATE", id); err != nil {
			return err
		}
		query += " FOR UPDATE OF a"
	}
	rows, err := tx.QueryContext(ctx, query, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	changed := make(map[int]InstanceSelection)
	for rows.Next() {
		var ruleID int
		var selection InstanceSelection
		var key, name string
		if err := rows.Scan(&ruleID, storedSelection{&ruleID, &selection}, &key, &name); err != nil {
			return err
		}
		for i, ref := range selection.Instances {
			if ref.Key == key {
				selection.Instances[i] = InstanceReference{Key: key, Name: name, Missing: true}
				changed[ruleID] = selection
				break
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for ruleID, selection := range changed {
		if _, err := tx.ExecContext(ctx, `UPDATE automations SET instance_selection = ? WHERE id = ?`, selection, ruleID); err != nil {
			return err
		}
	}
	return nil
}

func (s *InstanceStore) SelectionKeys(ctx context.Context) (map[string]struct{}, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT selection_key FROM instances WHERE selection_key IS NOT NULL")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	keys := make(map[string]struct{})
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		keys[key] = struct{}{}
	}
	return keys, rows.Err()
}
