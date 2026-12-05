// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
)

const restartTorrents = `{
	"` + stepHashA + `": {"name": "Amber.Field.S01E01.1080p.WEB-GRP", "size": 100, "ratio": 0.5, "added_on": 11, "progress": 1, "state": "stalledUP", "save_path": "/data", "content_path": "/data/a"},
	"` + stepHashB + `": {"name": "Birch.Lane.2024.2160p.BluRay-GRP", "size": 200, "ratio": 1.5, "added_on": 22, "progress": 1, "state": "stalledUP", "save_path": "/data", "content_path": "/data/b"},
	"` + stepHashC + `": {"name": "Cedar.Hill.S02E03.720p.HDTV-GRP", "size": 300, "ratio": 2.5, "added_on": 33, "progress": 1, "state": "stalledUP", "save_path": "/data", "content_path": "/data/c"}
}`

func restartService(svc *Service, db *database.DB) *Service {
	return NewService(Config{ApplyTimeout: DefaultConfig().ApplyTimeout}, svc.instanceStore, svc.ruleStore, models.NewAutomationActivityStore(db), nil, svc.syncManager, nil, nil, parityCrossMatcher{}, svc.backendPool)
}

func TestActivityTorrentsOfATagRunSurviveARestart(t *testing.T) {
	want := []models.ActivityTorrent{
		{Hash: stepHashA, Name: "Amber.Field.S01E01.1080p.WEB-GRP", TagsAdded: []string{"managed"}, Size: new(int64(100)), Ratio: new(0.5), AddedOn: new(int64(11))},
		{Hash: stepHashB, Name: "Birch.Lane.2024.2160p.BluRay-GRP", TagsAdded: []string{"managed"}, Size: new(int64(200)), Ratio: new(1.5), AddedOn: new(int64(22))},
		{Hash: stepHashC, Name: "Cedar.Hill.S02E03.720p.HDTV-GRP", TagsAdded: []string{"managed"}, Size: new(int64(300)), Ratio: new(2.5), AddedOn: new(int64(33))},
	}
	for _, dryRun := range []bool{false, true} {
		t.Run(map[bool]string{false: "live", true: "dry run"}[dryRun], func(t *testing.T) {
			svc, db, instanceIDs := newStubService(t, parityCrossMatcher{}, newStubQbt(t, restartTorrents))
			rule := stepRule(7, &models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeAdd}}})
			apply := svc.ApplyRuleNow
			if dryRun {
				apply = svc.ApplyRuleDryRun
			}
			activities, err := apply(t.Context(), instanceIDs[0], rule)
			require.NoError(t, err)
			require.Len(t, activities, 1)

			restarted := restartService(svc, db)
			page, err := restarted.GetActivityRun(t.Context(), instanceIDs[0], activities[0].ID, 2, 0)
			require.NoError(t, err)
			require.Equal(t, &models.ActivityTorrentPage{Total: 3, Items: want[:2]}, page)
			page, err = restarted.GetActivityRun(t.Context(), instanceIDs[0], activities[0].ID, 2, 2)
			require.NoError(t, err)
			require.Equal(t, &models.ActivityTorrentPage{Total: 3, Items: want[2:]}, page)
		})
	}
}

func TestActivityTorrentsOfAnEntryWithoutAListAreNotFound(t *testing.T) {
	svc, _, instanceIDs := newStubService(t, parityCrossMatcher{}, newStubQbt(t, restartTorrents))
	activity := &models.AutomationActivity{InstanceID: instanceIDs[0], Hash: stepHashA, Action: models.ActivityActionDeletedRatio, Outcome: models.ActivityOutcomeSuccess}
	require.NoError(t, svc.activityStore.Create(t.Context(), activity, nil))

	_, err := svc.GetActivityRun(t.Context(), instanceIDs[0], activity.ID, 200, 0)
	require.ErrorIs(t, err, ErrActivityRunNotFound)
}
