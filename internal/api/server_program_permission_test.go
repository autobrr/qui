// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestSettingAProgramToRunNeedsExternalProgramsRun(t *testing.T) {
	rig := newPermissionRig(t)
	instance, err := rig.deps.InstanceStore.Create(t.Context(), "seedbox", "http://127.0.0.1:1", "admin", "x", nil, nil, false, nil)
	require.NoError(t, err)
	program, err := rig.deps.ExternalProgramStore.Create(t.Context(), &models.ExternalProgramCreate{Name: "notify", Path: "/bin/true", Enabled: true})
	require.NoError(t, err)

	other, err := rig.deps.ExternalProgramStore.Create(t.Context(), &models.ExternalProgramCreate{Name: "other", Path: "/bin/true", Enabled: true})
	require.NoError(t, err)

	automationsWrite := models.Permission{Area: models.AreaAutomations, Level: models.LevelWrite}
	crossSeedWrite := models.Permission{Area: models.AreaCrossSeed, Level: models.LevelWrite}
	withoutRun := rig.key(t, automationsWrite, crossSeedWrite)
	withRun := rig.key(t, automationsWrite, crossSeedWrite, models.Permission{Area: models.AreaExternalPrograms, Level: models.LevelRun})

	conditions := fmt.Sprintf(`{"schemaVersion":"1","externalProgram":{"enabled":true,"programId":%d}}`, program.ID)
	rule := `{"name":"r","trackerPattern":"*","enabled":true,"conditions":` + conditions + `}`
	ruleWithoutProgram := `{"name":"r","trackerPattern":"*","enabled":true,"conditions":{"schemaVersion":"1","pause":{"enabled":true}}}`
	base := fmt.Sprintf("/api/instances/%d/automations", instance.ID)

	create := func(t *testing.T, owner models.RuleOwner, body, path string) int {
		t.Helper()
		status, answer := rig.sendBody(t, http.MethodPost, path, withRun, nil, body)
		require.Equal(t, http.StatusCreated, status, answer)
		rules, err := rig.deps.AutomationStore.List(t.Context(), owner)
		require.NoError(t, err)
		return rules[len(rules)-1].ID
	}
	plain := create(t, models.InstanceRuleOwner(instance.ID), ruleWithoutProgram, base)
	global := create(t, models.GlobalRuleOwner(), ruleWithoutProgram, "/api/automations/global")
	moved := create(t, models.InstanceRuleOwner(instance.ID), rule, base)

	for _, tt := range []struct {
		name, method, path, body string
		want                     int
	}{
		{name: "create a rule", method: http.MethodPost, path: base, body: rule, want: http.StatusCreated},
		{name: "update a rule", method: http.MethodPut, path: fmt.Sprintf("%s/%d", base, plain), body: rule, want: http.StatusOK},
		{name: "create a Global rule", method: http.MethodPost, path: "/api/automations/global", body: rule, want: http.StatusCreated},
		{name: "update a Global rule", method: http.MethodPut, path: fmt.Sprintf("/api/automations/global/%d", global), body: rule, want: http.StatusOK},
		{name: "move a rule to Global", method: http.MethodPost, path: "/api/automations/global/move", body: fmt.Sprintf(`{"instanceId":%d,"ruleId":%d}`, instance.ID, moved), want: http.StatusOK},
		{name: "patch the cross-seed settings", method: http.MethodPatch, path: "/api/cross-seed/settings", body: fmt.Sprintf(`{"runExternalProgramId":%d}`, other.ID), want: http.StatusOK},
		{name: "replace the cross-seed settings", method: http.MethodPut, path: "/api/cross-seed/settings", body: fmt.Sprintf(`{"runExternalProgramId":%d,"seasonPackCoverageThreshold":0.8}`, program.ID), want: http.StatusOK},
	} {
		t.Run(tt.name, func(t *testing.T) {
			status, answer := rig.sendBody(t, tt.method, tt.path, withoutRun, nil, tt.body)
			require.Equal(t, http.StatusForbidden, status, answer)
			require.Contains(t, answer, "API key needs External programs: run")

			status, answer = rig.sendBody(t, tt.method, tt.path, withRun, nil, tt.body)
			require.Equal(t, tt.want, status, answer)
		})
	}

	unchanged := fmt.Sprintf(`{"runExternalProgramId":%d,"seasonPackCoverageThreshold":0.8}`, program.ID)
	status, answer := rig.sendBody(t, http.MethodPut, "/api/cross-seed/settings", withRun, nil, unchanged)
	require.Equal(t, http.StatusOK, status, answer)
	for _, tt := range []struct {
		name, method, path, body string
		want                     int
	}{
		{name: "cross-seed settings with the saved program", method: http.MethodPut, path: "/api/cross-seed/settings", body: unchanged, want: http.StatusOK},
		{name: "a rule without a program", method: http.MethodPost, path: base, body: ruleWithoutProgram, want: http.StatusCreated},
		{name: "cross-seed settings without a program", method: http.MethodPatch, path: "/api/cross-seed/settings", body: `{"runExternalProgramId":null}`, want: http.StatusOK},
	} {
		t.Run(tt.name, func(t *testing.T) {
			status, answer := rig.sendBody(t, tt.method, tt.path, withoutRun, nil, tt.body)
			require.Equal(t, tt.want, status, answer)
		})
	}
}
