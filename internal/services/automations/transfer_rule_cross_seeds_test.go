// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/transfer"
)

func allowedOf(t *testing.T, req transfer.Request) []string {
	t.Helper()
	if req.Allowed.IsZero() {
		return nil
	}
	data, err := json.Marshal(req.Allowed)
	require.NoError(t, err)
	var hashes []string
	require.NoError(t, json.Unmarshal(data, &hashes))
	return hashes
}

func TestTransferToInstanceLeavesTheCrossSeedsThatTheRuleDidNotMatch(t *testing.T) {
	svc, _, runner, instanceIDs := transferRig(t, everyActionTorrents())
	leave := transferRule(1, instanceIDs[1], models.TransferToInstanceAction{SavePath: "/archive", LeaveCrossSeeds: true,
		Condition: &models.RuleCondition{Field: models.FieldName, Operator: models.OperatorNotEqual, Value: "doomed"}})
	take := transferRule(2, instanceIDs[1], models.TransferToInstanceAction{SavePath: "/archive", Condition: nameIs("doomed")})
	rules := []*models.Automation{leave, take}

	_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, true)
	require.NoError(t, err)
	_, err = svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
	require.NoError(t, err)

	require.Len(t, runner.started, 3)
	for _, req := range runner.started {
		switch req.Hash {
		case doomedHash:
			require.False(t, req.LeaveCrossSeeds)
			require.Nil(t, allowedOf(t, req), "a rule that moves the cross-seeds names no torrents")
		default:
			require.True(t, req.LeaveCrossSeeds)
			require.ElementsMatch(t, []string{runningHash, stoppedHash}, allowedOf(t, req), "the torrents that the rule matched in the run")
		}
	}
	require.Equal(t, runner.previews, runner.started, "the dry run asks for the Transfers that the run starts")
}
