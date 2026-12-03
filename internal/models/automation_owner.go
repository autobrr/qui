// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"database/sql"
	"database/sql/driver"
	"encoding/json/v2"
	"fmt"
)

type RuleOwner struct {
	instanceID int
	global     bool
}

func InstanceRuleOwner(instanceID int) RuleOwner {
	return RuleOwner{instanceID: instanceID}
}

func GlobalRuleOwner() RuleOwner {
	return RuleOwner{global: true}
}

func (o RuleOwner) Global() bool {
	return o.global
}

func (o RuleOwner) IsZero() bool {
	return o.global
}

func (o *RuleOwner) Scan(src any) error {
	var id sql.NullInt64
	if err := id.Scan(src); err != nil {
		return fmt.Errorf("read the instance of a rule: %w", err)
	}
	if !id.Valid {
		*o = GlobalRuleOwner()
		return nil
	}
	*o = InstanceRuleOwner(int(id.Int64))
	return nil
}

func (o RuleOwner) Value() (driver.Value, error) {
	if o.global {
		return nil, nil
	}
	return int64(o.instanceID), nil
}

func (o RuleOwner) MarshalJSON() ([]byte, error) {
	if o.global {
		return []byte("null"), nil
	}
	return json.Marshal(o.instanceID)
}

func (o *RuleOwner) UnmarshalJSON(data []byte) error {
	var id *int
	if err := json.Unmarshal(data, &id); err != nil {
		return err
	}
	if id == nil {
		*o = GlobalRuleOwner()
		return nil
	}
	*o = InstanceRuleOwner(*id)
	return nil
}

func (o RuleOwner) where() (string, []any) {
	if o.global {
		return "instance_id IS NULL", nil
	}
	return "instance_id = ?", []any{o.instanceID}
}
