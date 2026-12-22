// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"errors"
	"testing"

	"github.com/autobrr/qui/internal/models"
)

func TestValidateRule_WindowsRejectsPathAlways(t *testing.T) {
	rule := &models.Automation{
		Name:            "Windows path source",
		TrackerPattern:  "*",
		Enabled:         true,
		Conditions:      &models.ActionConditions{Pause: &models.PauseAction{Enabled: true}},
		FreeSpaceSource: &models.FreeSpaceSource{Type: models.FreeSpaceSourcePath, Path: "/mnt/data"},
	}

	ruleErr, ok := errors.AsType[*RuleError](ValidateRule(rule, &models.Instance{HasLocalFilesystemAccess: true}))
	if !ok {
		t.Fatalf("ValidateRule() on Windows: expected a RuleError")
	}
	if ruleErr.Message != errMsgWindowsPathSourceNotSupported {
		t.Errorf("ValidateRule() on Windows: msg = %q, want %q", ruleErr.Message, errMsgWindowsPathSourceNotSupported)
	}
}
