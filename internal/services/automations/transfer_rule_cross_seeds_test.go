// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/pkg/infohash"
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
	require.Len(t, runner.previews, 2*len(runner.started), "the plan of each run asks for each Transfer once")
	require.Equal(t, runner.previews[:3], runner.started, "the dry run asks for the Transfers that the run starts")
}

func TestTransferToInstanceDryRunListsOneOfTwoTransfersThatLeaveEachOther(t *testing.T) {
	svc, db, runner, instanceIDs := transferRig(t, everyActionTorrents())
	runner.preview = map[string]*transfer.Preview{
		runningHash: {Way: transfer.WaySFTP, Members: members(runningHash), Left: []infohash.Hash{mustHash(stoppedHash)}},
		stoppedHash: {Way: transfer.WaySFTP, Members: members(stoppedHash), Left: []infohash.Hash{mustHash(runningHash)}},
	}
	rules := []*models.Automation{
		transferRule(1, instanceIDs[1], models.TransferToInstanceAction{SavePath: "/archive", LeaveCrossSeeds: true, Condition: nameIs("running")}),
		transferRule(2, instanceIDs[1], models.TransferToInstanceAction{SavePath: "/archive", LeaveCrossSeeds: true, Condition: nameIs("stopped")}),
	}

	activities, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, true)
	require.NoError(t, err)
	var listed []string
	for _, view := range transferActivities(t, svc, instanceIDs[0], activities) {
		for _, item := range view.Items {
			listed = append(listed, item.Hash)
		}
	}
	runner.startErr = map[string]error{runningHash: transfer.ErrClaimed}
	_, err = svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
	require.NoError(t, err)

	var started []string
	for _, activity := range storedTransferActivities(t, db, instanceIDs[0]) {
		if activity.Outcome == models.ActivityOutcomeSuccess {
			started = append(started, activity.Hash)
		}
	}
	require.Equal(t, []string{stoppedHash}, started, "the later rule starts first and holds the cross-seed that it leaves")
	require.Equal(t, started, listed, "the dry run lists the Transfers that the run starts")
}

func TestDryRunHoldsEachTorrentThatATransferReads(t *testing.T) {
	hashes := func(values ...string) []infohash.Hash { return infohash.ParseAll(values) }
	for _, tc := range []struct {
		name    string
		preview transfer.Preview
	}{
		{name: "cross-seeds left on the source", preview: transfer.Preview{Members: members(runningHash), Left: hashes(stoppedHash, doomedHash)}},
		{name: "other versions of the torrent", preview: transfer.Preview{Members: members(runningHash), Versions: hashes(stoppedHash, doomedHash)}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.ElementsMatch(t, hashes(runningHash, stoppedHash, doomedHash), heldBy(&tc.preview))
		})
	}
}

func TestTransferToInstanceRunStartsTheTransfersThatTheDryRunLists(t *testing.T) {
	svc, _, runner, instanceIDs := transferRig(t, everyActionTorrents())
	runner.preview = map[string]*transfer.Preview{
		runningHash: {Way: transfer.WaySFTP, Members: members(runningHash), Left: []infohash.Hash{mustHash(doomedHash)}},
		stoppedHash: {Way: transfer.WaySFTP, Members: members(stoppedHash), Left: []infohash.Hash{mustHash(doomedHash)}},
	}
	rules := []*models.Automation{
		transferRule(1, instanceIDs[1], models.TransferToInstanceAction{SavePath: "/archive", LeaveCrossSeeds: true, Condition: nameIs("running")}),
		transferRule(2, instanceIDs[1], models.TransferToInstanceAction{SavePath: "/archive", LeaveCrossSeeds: true, Condition: nameIs("stopped")}),
	}

	activities, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, true)
	require.NoError(t, err)
	var listed []string
	for _, view := range transferActivities(t, svc, instanceIDs[0], activities) {
		for _, item := range view.Items {
			listed = append(listed, item.Hash)
		}
	}
	_, err = svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
	require.NoError(t, err)

	require.Equal(t, []string{stoppedHash}, listed, "both Transfers read the files of the pack that they leave")
	require.Equal(t, listed, runner.hashes(), "the run starts the Transfers of the plan, even when the first one ends before the second one starts")
}

func TestTransferToInstanceStartsTheTransferThatItsPlanChecked(t *testing.T) {
	for _, tc := range []struct {
		name      string
		tag       bool
		previewed bool
	}{
		{name: "a run that only moves the torrent", previewed: true},
		{name: "a run that also tags the torrent whose tags the Transfer keeps", tag: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, _, runner, instanceIDs := transferRig(t, everyActionTorrents())
			rule := transferRule(1, instanceIDs[1], models.TransferToInstanceAction{SavePath: "/archive", TagsFromSource: true, Condition: nameIs("running")})
			if tc.tag {
				rule.Conditions.Tags = []*models.TagAction{{Enabled: true, Tags: []string{"moved"}, Mode: models.TagModeAdd, Condition: nameIs("running")}}
			}

			_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, []*models.Automation{rule}, false)
			require.NoError(t, err)

			require.Equal(t, []string{runningHash}, runner.hashes())
			require.Equal(t, []bool{tc.previewed}, runner.previewed, "the start takes the check of the plan unless the run changes the tags that the Transfer keeps")
		})
	}
}
