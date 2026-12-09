// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/transfer"
)

func TestTransferToInstanceWaitsForAnExportToAnotherInstance(t *testing.T) {
	for _, tc := range []struct {
		name          string
		exported      string
		toTheSameSide bool
		started       []string
		asked         int
	}{
		{name: "the Export is still to do", exported: `{}`, started: []string{}},
		{name: "the other instance has the torrent", exported: snapshotTorrent, started: []string{runningHash}, asked: 1},
		{name: "the Export goes to the target of the Transfer", exported: `{}`, toTheSameSide: true, started: []string{runningHash}, asked: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, _, instanceIDs := newStubService(t, nil, newStubQbt(t, snapshotTorrent), newStubQbt(t, tc.exported), newStubQbt(t, `{}`))
			runner := &transfers{}
			svc.SetTransferRunner(runner)
			svc.SetExportRunner(exportsEnd{})
			transferTarget := instanceIDs[2]
			if tc.toTheSameSide {
				transferTarget = instanceIDs[1]
			}
			rule := transferRule(1, transferTarget, models.TransferToInstanceAction{SavePath: "/archive"})
			rule.Conditions.ExportToInstance = &models.ExportToInstanceAction{Enabled: true, TargetInstanceID: instanceIDs[1], SavePath: "/exported"}

			_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, []*models.Automation{rule}, false)
			require.NoError(t, err)

			require.Equal(t, tc.started, runner.hashes())
			require.Len(t, runner.previews, tc.asked)
		})
	}
}

func TestTransferToInstanceWaitsForTheExportOfACrossSeed(t *testing.T) {
	crossSeed := `{"` + stoppedHash + `":{"name":"stopped","state":"stoppedUP","progress":1,"size":10}}`
	for _, tc := range []struct {
		name     string
		exported string
		alone    bool
		refused  bool
		listed   int
		started  []string
	}{
		{name: "the Export of the cross-seed is still to do", exported: `{}`, started: []string{}},
		{name: "the other instance has the cross-seed", exported: crossSeed, listed: 1, started: []string{runningHash}},
		{name: "the Transfer takes no cross-seed along", exported: `{}`, alone: true, listed: 1, started: []string{runningHash}},
		{name: "the module does not say what the Transfer takes along", exported: `{}`, refused: true, listed: 1, started: []string{}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, _, instanceIDs := newStubService(t, nil, newStubQbt(t, everyActionTorrents()), newStubQbt(t, tc.exported), newStubQbt(t, `{}`))
			runner := &transfers{}
			if !tc.alone {
				runner.preview = map[string]*transfer.Preview{runningHash: {Way: transfer.WaySFTP, Bytes: 10,
					Members: members(runningHash, stoppedHash)}}
			}
			if tc.refused {
				runner.previewErr = map[string]error{runningHash: errors.New("no answer")}
			}
			svc.SetTransferRunner(runner)
			svc.SetExportRunner(exportsEnd{})
			rules := []*models.Automation{
				transferRule(1, instanceIDs[2], models.TransferToInstanceAction{SavePath: "/archive", Condition: nameIs("running")}),
				{ID: 2, Name: "export the cross-seed", TrackerPattern: "*", Enabled: true, SortOrder: 2, Conditions: &models.ActionConditions{
					ExportToInstance: &models.ExportToInstanceAction{Enabled: true, TargetInstanceID: instanceIDs[1], SavePath: "/exported", Condition: nameIs("stopped")}}},
			}

			planned, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, true)
			require.NoError(t, err)
			require.Len(t, transferActivities(t, svc, instanceIDs[0], planned), tc.listed)

			_, err = svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
			require.NoError(t, err)
			require.Equal(t, tc.started, runner.hashes())
		})
	}
}

func TestTransferToInstanceThatADeleteOfTheRunNoLongerRefusesGoesThroughTheRunPlanAgain(t *testing.T) {
	for _, tc := range []struct {
		name    string
		exports bool
		started []string
	}{
		{name: "it waits for the Export of a cross-seed", exports: true, started: []string{}},
		{name: "it starts", started: []string{runningHash}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, _, instanceIDs := newStubService(t, nil, newStubQbt(t, everyActionTorrents()), newStubQbt(t, `{}`), newStubQbt(t, `{}`))
			runner := &transfers{preview: map[string]*transfer.Preview{runningHash: {Way: transfer.WaySFTP, Bytes: 10, Members: members(runningHash, stoppedHash)}}}
			runner.refuses = func(hash string) error {
				if hash == runningHash && svc.syncManager.Edits(instanceIDs[0]) == 0 {
					return errors.New("doomed shares the files of this torrent: v2 and hybrid torrents are unsupported")
				}
				return nil
			}
			svc.SetTransferRunner(runner)
			svc.SetExportRunner(exportsEnd{})
			rules := []*models.Automation{
				transferRule(1, instanceIDs[2], models.TransferToInstanceAction{SavePath: "/archive", Condition: nameIs("running")}),
				{ID: 3, Name: "drop the hybrid cross-seed", TrackerPattern: "*", Enabled: true, SortOrder: 3, Conditions: &models.ActionConditions{
					Delete: &models.DeleteAction{Enabled: true, Mode: models.DeleteModeKeepFiles, Condition: nameIs("doomed")}}},
			}
			if tc.exports {
				rules = append(rules, &models.Automation{ID: 2, Name: "export the cross-seed", TrackerPattern: "*", Enabled: true, SortOrder: 2, Conditions: &models.ActionConditions{
					ExportToInstance: &models.ExportToInstanceAction{Enabled: true, TargetInstanceID: instanceIDs[1], SavePath: "/exported", Condition: nameIs("stopped")}}})
			}

			activities, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
			require.NoError(t, err)

			require.Positive(t, svc.syncManager.Edits(instanceIDs[0]), "the run deleted the hybrid cross-seed")
			require.Equal(t, tc.started, runner.hashes())
			recorded := []string{}
			for _, activity := range activities {
				if activity.Action == models.ActivityActionTransferredToInstance {
					recorded = append(recorded, activity.Hash)
				}
			}
			require.Equal(t, tc.started, recorded, "the run records only the Transfer that it starts")
		})
	}
}

type exportsEnd struct{}

func (exportsEnd) Export(context.Context, transfer.ExportRequest) (int64, <-chan transfer.ExportResult, error) {
	done := make(chan transfer.ExportResult)
	close(done)
	return 1, done, nil
}

type staleOnce struct {
	*transfers
	stale bool
}

func (s *staleOnce) StartPreviewed(ctx context.Context, req transfer.Request, preview *transfer.Preview) (int64, error) {
	if !s.stale {
		s.stale = true
		return 0, transfer.ErrPlanStale
	}
	return s.transfers.StartPreviewed(ctx, req, preview)
}

func TestTransferToInstanceLooksAgainOnceAtAStalePreview(t *testing.T) {
	svc, _, instanceIDs := newStubService(t, nil, newStubQbt(t, everyActionTorrents()), newStubQbt(t, `{}`))
	runner := &transfers{}
	svc.SetTransferRunner(&staleOnce{transfers: runner})
	rules := []*models.Automation{transferRule(1, instanceIDs[1], models.TransferToInstanceAction{SavePath: "/archive", Condition: nameIs("running")})}

	_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
	require.NoError(t, err)

	require.Len(t, runner.previews, 2, "the stale preview gets one new look")
	require.Equal(t, []string{runningHash}, runner.hashes())
}

func TestARefusedTransferPreviewGetsNoNewLookWithoutAWrite(t *testing.T) {
	svc, _, instanceIDs := newStubService(t, nil, newStubQbt(t, everyActionTorrents()), newStubQbt(t, `{}`))
	runner := &transfers{previewErr: map[string]error{runningHash: errors.New("refused")}}
	svc.SetTransferRunner(runner)
	rules := []*models.Automation{transferRule(1, instanceIDs[1], models.TransferToInstanceAction{SavePath: "/archive", Condition: nameIs("running")})}

	_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
	require.NoError(t, err)

	require.Len(t, runner.previews, 1)
	require.Empty(t, runner.hashes())
}
