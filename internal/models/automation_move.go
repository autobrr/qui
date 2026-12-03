// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/autobrr/qui/internal/dbinterface"
)

var ErrRuleChanged = errors.New("the rule changed while it moved")

type MovedToGlobal struct {
	Rule     *Automation            `json:"rule"`
	SameName []*AutomationReference `json:"sameNameRules"`
}

func (s *AutomationStore) MoveToGlobal(ctx context.Context, instanceID, id int, check func(*Automation) error) (*MovedToGlobal, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var name, conditionsJSON string
	if err := tx.QueryRowContext(ctx, `SELECT name, conditions FROM automations WHERE id = ? AND instance_id = ?`, id, instanceID).Scan(&name, &conditionsJSON); err != nil {
		return nil, err
	}
	var conditions ActionConditions
	if err := json.Unmarshal([]byte(conditionsJSON), &conditions); err != nil {
		return nil, fmt.Errorf("failed to unmarshal conditions for automation %d: %w", id, err)
	}
	conditions.Normalize()
	if err := check(&Automation{ID: id, Owner: GlobalRuleOwner(), Name: name, Conditions: &conditions}); err != nil {
		return nil, err
	}
	rules, err := ruleNames(ctx, tx)
	if err != nil {
		return nil, err
	}
	var globalNames []string
	var sameName []*AutomationReference
	for _, rule := range rules {
		switch {
		case rule.Owner.Global():
			globalNames = append(globalNames, rule.Name)
		case rule.Owner != InstanceRuleOwner(instanceID) && strings.EqualFold(rule.Name, name):
			sameName = append(sameName, rule)
		}
	}

	res, err := tx.ExecContext(ctx, `
		UPDATE automations
		SET instance_id = NULL, enabled = 0, name = ?, sort_order = (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM automations WHERE instance_id IS NULL)
		WHERE id = ? AND instance_id = ? AND conditions = ?`,
		importedName(name, globalNames), id, instanceID, conditionsJSON)
	if err != nil {
		return nil, err
	}
	if moved, err := res.RowsAffected(); err != nil || moved == 0 {
		return nil, cmp.Or(err, ErrRuleChanged)
	}
	if err := removeRulePendingDeletes(ctx, tx, id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	rule, err := s.Get(ctx, GlobalRuleOwner(), id)
	if err != nil {
		return nil, err
	}
	if sameName == nil {
		sameName = []*AutomationReference{}
	}
	return &MovedToGlobal{Rule: rule, SameName: sameName}, nil
}

func ruleNames(ctx context.Context, tx dbinterface.TxQuerier) ([]*AutomationReference, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id, instance_id, name FROM automations ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var refs []*AutomationReference
	for rows.Next() {
		var ref AutomationReference
		if err := rows.Scan(&ref.ID, &ref.Owner, &ref.Name); err != nil {
			return nil, err
		}
		refs = append(refs, &ref)
	}
	return refs, rows.Err()
}

func importedName(name string, taken []string) string {
	free := func(candidate string) bool {
		return !slices.ContainsFunc(taken, func(other string) bool { return strings.EqualFold(other, candidate) })
	}
	if free(name) {
		return name
	}
	candidate := name + " (imported)"
	for n := 2; !free(candidate); n++ {
		candidate = fmt.Sprintf("%s (imported %d)", name, n)
	}
	return candidate
}
