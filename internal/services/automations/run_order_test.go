// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
)

const (
	runningHash             = "1111111111111111111111111111111111111111"
	stoppedHash             = "2222222222222222222222222222222222222222"
	doomedHash              = "3333333333333333333333333333333333333333"
	missingTargetInstanceID = 999
)

var writeActionKeys = map[string]string{
	"torrents/setUploadLimit":    "speedLimits",
	"torrents/setDownloadLimit":  "speedLimits",
	"torrents/setShareLimits":    "shareLimits",
	"torrents/pause":             "pause",
	"torrents/stop":              "pause",
	"torrents/resume":            "resume",
	"torrents/start":             "resume",
	"torrents/recheck":           "recheck",
	"torrents/reannounce":        "reannounce",
	"torrents/setAutoManagement": "autoManagement",
	"torrents/setTags":           "tag",
	"torrents/addTags":           "tag",
	"torrents/removeTags":        "tag",
	"torrents/createTags":        "tag",
	"torrents/deleteTags":        "tag",
	"torrents/setCategory":       "category",
	"torrents/createCategory":    "category",
	"torrents/setLocation":       "move",
	"torrents/delete":            "delete",
}

var activityActionKeys = map[models.ActivityAction]string{
	models.ActivityActionSpeedLimitsChanged:    "speedLimits",
	models.ActivityActionShareLimitsChanged:    "shareLimits",
	models.ActivityActionPaused:                "pause",
	models.ActivityActionResumed:               "resume",
	models.ActivityActionRechecked:             "recheck",
	models.ActivityActionReannounced:           "reannounce",
	models.ActivityActionAutoManaged:           "autoManagement",
	models.ActivityActionTagsChanged:           "tag",
	models.ActivityActionCategoryChanged:       "category",
	models.ActivityActionMoved:                 "move",
	models.ActivityActionExternalProgram:       "externalProgram",
	models.ActivityActionExportedToInstance:    "exportToInstance",
	models.ActivityActionDeletedCondition:      "delete",
	models.ActivityActionTransferredToInstance: "transferToInstance",
}

func collapse(keys []string) []string {
	return slices.Compact(slices.Clone(keys))
}

func everyActionTorrents() string {
	torrent := func(name, state string) string {
		return `{"name":"` + name + `","state":"` + state + `","progress":1,"size":10,"ratio":1,"up_limit":0,"dl_limit":0,"ratio_limit":-2,"seeding_time_limit":-2,"auto_tmm":false,"tags":"","category":"","save_path":"/data","content_path":"/data/` + name + `"}`
	}
	return `{"` + runningHash + `":` + torrent("running", "stalledUP") +
		`,"` + stoppedHash + `":` + torrent("stopped", "stoppedUP") +
		`,"` + doomedHash + `":` + torrent("doomed", "stalledUP") + `}`
}

func nameIs(name string) *models.RuleCondition {
	return &models.RuleCondition{Field: models.FieldName, Operator: models.OperatorEqual, Value: name}
}

func everyActionRules() []*models.Automation {
	upload := int64(100)
	download := int64(200)
	ratio := 2.0
	return []*models.Automation{
		{
			ID: 1, Name: "every action", TrackerPattern: "*", Enabled: true, SortOrder: 0,
			Conditions: &models.ActionConditions{
				SpeedLimits:      &models.SpeedLimitAction{Enabled: true, UploadKiB: &upload, DownloadKiB: &download},
				ShareLimits:      &models.ShareLimitsAction{Enabled: true, RatioLimit: &ratio},
				Pause:            &models.PauseAction{Enabled: true},
				Recheck:          &models.RecheckAction{Enabled: true},
				Reannounce:       &models.ReannounceAction{Enabled: true},
				AutoManagement:   &models.AutoManagementAction{Enabled: true},
				Tags:             []*models.TagAction{{Enabled: true, Tags: []string{"ordered"}, Mode: models.TagModeAdd}},
				Category:         &models.CategoryAction{Enabled: true, Category: "sorted"},
				Move:             &models.MoveAction{Enabled: true, Path: "/moved", Condition: nameIs("running")},
				ExternalProgram:  &models.ExternalProgramAction{Enabled: true, ProgramID: 1},
				ExportToInstance: &models.ExportToInstanceAction{Enabled: true, TargetInstanceID: missingTargetInstanceID},
			},
		},
		{
			ID: 2, Name: "resume", TrackerPattern: "*", Enabled: true, SortOrder: 1,
			Conditions: &models.ActionConditions{Resume: &models.ResumeAction{Enabled: true}},
		},
		{
			ID: 3, Name: "delete", TrackerPattern: "*", Enabled: true, SortOrder: 2,
			Conditions: &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeKeepFiles, Condition: nameIs("doomed")}},
		},
		{
			ID: 4, Name: "transfer", TrackerPattern: "*", Enabled: true, SortOrder: 3,
			Conditions: &models.ActionConditions{TransferToInstance: &models.TransferToInstanceAction{
				Enabled: true, TargetInstanceID: missingTargetInstanceID, SavePath: "/archive", Condition: nameIs("stopped"),
			}},
		},
	}
}

func activityKeysByID(t *testing.T, db *database.DB, instanceID int) []string {
	t.Helper()
	rows, err := db.QueryContext(t.Context(), `SELECT action FROM automation_activity WHERE instance_id = ? ORDER BY id`, instanceID)
	require.NoError(t, err)
	defer rows.Close()

	var keys []string
	for rows.Next() {
		var action models.ActivityAction
		require.NoError(t, rows.Scan(&action))
		key, ok := activityActionKeys[action]
		require.True(t, ok, "activity action %q has no run order key", action)
		keys = append(keys, key)
	}
	require.NoError(t, rows.Err())
	return keys
}

func TestApplyRules_SendsActionsInRunOrder(t *testing.T) {
	stub := newStubQbt(t, everyActionTorrents())
	svc, db, instanceIDs := newStubService(t, nil, stub)
	runner := &transfers{}
	svc.SetTransferRunner(runner)

	_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, everyActionRules(), false)
	require.NoError(t, err)
	require.Equal(t, []string{stoppedHash}, runner.hashes(), "only the torrent of the Transfer rule starts a Transfer")

	writes := stub.recordedWrites()
	requestKeys := make([]string, 0, len(writes))
	for _, write := range writes {
		key, ok := writeActionKeys[write.path]
		require.True(t, ok, "write %q has no run order key", write.path)
		requestKeys = append(requestKeys, key)
	}
	synchronous := slices.DeleteFunc(slices.Clone(ActionRunOrder), func(key string) bool {
		return key == "externalProgram" || key == "exportToInstance" || key == "transferToInstance"
	})
	require.Equal(t, synchronous, collapse(requestKeys), "write requests out of run order")

	require.Equal(t, ActionRunOrder, collapse(activityKeysByID(t, db, instanceIDs[0])), "activity rows out of run order")
}

func TestApplyRulesDryRun_ReportsActionsInRunOrder(t *testing.T) {
	stub := newStubQbt(t, everyActionTorrents())
	svc, _, instanceIDs := newStubService(t, nil, stub)
	runner := &transfers{}
	svc.SetTransferRunner(runner)

	activities, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, everyActionRules(), true)
	require.NoError(t, err)
	require.Empty(t, stub.recordedWrites(), "a dry run sends no writes")
	require.Len(t, runner.previews, 1, "only the torrent of the Transfer rule gets a preview")
	require.Equal(t, stoppedHash, runner.previews[0].Hash)

	keys := make([]string, 0, len(activities))
	for _, activity := range activities {
		key, ok := activityActionKeys[activity.Action]
		require.True(t, ok, "activity action %q has no run order key", activity.Action)
		keys = append(keys, key)
	}
	require.Equal(t, ActionRunOrder, collapse(keys))
}

func TestApplyRules_DeleteDropsTheTorrentsOwnActions(t *testing.T) {
	stub := newStubQbt(t, everyActionTorrents())
	svc, _, instanceIDs := newStubService(t, nil, stub)
	rules := []*models.Automation{
		{
			ID: 1, Name: "tag", TrackerPattern: "*", Enabled: true, SortOrder: 0,
			Conditions: &models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Tags: []string{"seen"}, Mode: models.TagModeAdd}}},
		},
		{
			ID: 2, Name: "delete", TrackerPattern: "*", Enabled: true, SortOrder: 1,
			Conditions: &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeKeepFiles, Condition: nameIs("doomed")}},
		},
	}

	_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
	require.NoError(t, err)

	tagged := map[string]bool{}
	var deleted []string
	for _, write := range stub.recordedWrites() {
		switch writeActionKeys[write.path] {
		case "tag":
			for hash := range strings.SplitSeq(write.form.Get("hashes"), "|") {
				tagged[hash] = true
			}
		case "delete":
			deleted = append(deleted, strings.Split(write.form.Get("hashes"), "|")...)
		}
	}
	require.Equal(t, []string{doomedHash}, deleted)
	require.True(t, tagged[runningHash], "the torrent no rule deletes is tagged")
	require.False(t, tagged[doomedHash], "the deleted torrent must not be tagged")
}

const snapshotTorrent = `{"` + runningHash + `":{"name":"running","state":"stalledUP","progress":1,"size":10,"category":"old","tags":"","save_path":"/data","content_path":"/data/running"}}`

func TestApplyRulesDryRun_RulesSeeStartOfRunTorrent(t *testing.T) {
	stub := newStubQbt(t, snapshotTorrent)
	svc, _, instanceIDs := newStubService(t, nil, stub)
	categoryIs := func(category string) *models.RuleCondition {
		return &models.RuleCondition{Field: models.FieldCategory, Operator: models.OperatorEqual, Value: category}
	}
	rules := []*models.Automation{
		{
			ID: 1, Name: "recategorise", TrackerPattern: "*", Enabled: true, SortOrder: 0,
			Conditions: &models.ActionConditions{
				Category: &models.CategoryAction{Enabled: true, Category: "new"},
				Move:     &models.MoveAction{Enabled: true, Path: "/data/{{ .Category }}"},
			},
		},
		{
			ID: 2, Name: "old category", TrackerPattern: "*", Enabled: true, SortOrder: 1,
			Conditions: &models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Tags: []string{"saw-old"}, Mode: models.TagModeAdd, Condition: categoryIs("old")}}},
		},
		{
			ID: 3, Name: "new category", TrackerPattern: "*", Enabled: true, SortOrder: 2,
			Conditions: &models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Tags: []string{"saw-new"}, Mode: models.TagModeAdd, Condition: categoryIs("new")}}},
		},
	}

	activities, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, true)
	require.NoError(t, err)

	details := map[models.ActivityAction]map[string]json.RawMessage{}
	for _, activity := range activities {
		var d map[string]json.RawMessage
		require.NoError(t, json.Unmarshal(activity.Details, &d))
		details[activity.Action] = d
	}
	require.Contains(t, details, models.ActivityActionCategoryChanged, "rule 1 changes the category")
	require.JSONEq(t, `{"saw-old":1}`, string(details[models.ActivityActionTagsChanged]["added"]), "only the old category matches")
	require.JSONEq(t, `{"/data/old":1}`, string(details[models.ActivityActionMoved]["paths"]), "the move path uses the old category")
}

func TestApplyRules_ExportSeesStartOfRunTorrent(t *testing.T) {
	source := newStubQbt(t, snapshotTorrent)
	target := newStubQbt(t, `{}`)
	target.torrentsAfterAdd = `{"` + runningHash + `":{"name":"running","state":"stalledUP","progress":1,"size":10,"save_path":"/target/old"}}`
	svc, db, instanceIDs := newStubService(t, nil, source, target)
	exportOnTransfers(t, svc, db)
	rules := []*models.Automation{{
		ID: 1, Name: "recategorise and export", TrackerPattern: "*", Enabled: true,
		Conditions: &models.ActionConditions{
			Category:         &models.CategoryAction{Enabled: true, Category: "new"},
			ExportToInstance: &models.ExportToInstanceAction{Enabled: true, TargetInstanceID: instanceIDs[1], SavePath: "/target/{{ .Category }}"},
		},
	}}

	_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
	require.NoError(t, err)

	require.True(t, slices.ContainsFunc(source.recordedWrites(), func(w stubWrite) bool {
		return w.path == "torrents/setCategory" && w.form.Get("category") == "new"
	}), "the category changes before the export")
	var savePaths []string
	for _, write := range target.recordedWrites() {
		if write.path == "torrents/add" {
			savePaths = append(savePaths, write.form.Get("savepath"))
		}
	}
	require.Equal(t, []string{"/target/old"}, savePaths)
}

func TestApplyRule_IsGroupedSelectsOnlyTheUnpairedTorrent(t *testing.T) {
	const torrents = `{
		"` + stepHashA + `":{"name":"first","state":"stalledUP","progress":1,"size":10,"save_path":"/data","content_path":"/data/pair"},
		"` + stepHashB + `":{"name":"second","state":"stalledUP","progress":1,"size":10,"save_path":"/data","content_path":"/data/pair"},
		"` + stepHashC + `":{"name":"solo","state":"stalledUP","progress":1,"size":10,"save_path":"/data","content_path":"/data/solo"}
	}`
	cond := &models.RuleCondition{Field: models.FieldIsGrouped, GroupID: GroupCrossSeedContentSavePath, Operator: models.OperatorEqual, Value: "false"}
	for _, tc := range []struct {
		action     models.ActivityAction
		conditions models.ActionConditions
	}{
		{models.ActivityActionAutoManaged, models.ActionConditions{
			AutoManagement: &models.AutoManagementAction{Enabled: true, Condition: cond},
		}},
		{models.ActivityActionExportedToInstance, models.ActionConditions{
			ExportToInstance: &models.ExportToInstanceAction{Enabled: true, SavePath: "/target/{{ .Name }}", Condition: cond},
		}},
		{models.ActivityActionTransferredToInstance, models.ActionConditions{
			TransferToInstance: &models.TransferToInstanceAction{Enabled: true, SavePath: "/target", Condition: cond},
		}},
	} {
		t.Run(string(tc.action), func(t *testing.T) {
			source, target := newStubQbt(t, torrents), newStubQbt(t, `{}`)
			target.torrentsAfterAdd = `{"` + stepHashC + `":{"name":"solo","state":"stalledUP","progress":1,"size":10,"save_path":"/target/solo"}}`
			svc, db, ids := newStubService(t, nil, source, target)
			runner := &transfers{}
			if export := tc.conditions.ExportToInstance; export != nil {
				exportOnTransfers(t, svc, db)
				export.TargetInstanceID = ids[1]
			}
			if transfer := tc.conditions.TransferToInstance; transfer != nil {
				svc.SetTransferRunner(runner)
				transfer.TargetInstanceID = ids[1]
			}
			rule := stepRule(1, &tc.conditions)
			checkItems := func(t *testing.T, activity *models.AutomationActivity) {
				t.Helper()
				page, err := svc.GetActivityRun(t.Context(), ids[0], activity.ID, 10, 0)
				require.NoError(t, err)
				require.Len(t, page.Items, 1)
				require.Equal(t, stepHashC, page.Items[0].Hash)
			}
			t.Run("dry run", func(t *testing.T) {
				dry, err := svc.ApplyRuleDryRun(t.Context(), ids[0], rule)
				require.NoError(t, err)
				require.Empty(t, source.recordedWrites())
				require.Empty(t, target.recordedWrites())
				require.Empty(t, runner.hashes())
				require.Len(t, dry, 1)
				require.Equal(t, tc.action, dry[0].Action)
				require.Equal(t, models.ActivityOutcomeDryRun, dry[0].Outcome)
				checkItems(t, dry[0])
			})
			t.Run("live", func(t *testing.T) {
				live, err := svc.ApplyRuleNow(t.Context(), ids[0], rule)
				require.NoError(t, err)
				switch {
				case tc.conditions.AutoManagement != nil:
					writes := source.recordedWrites()
					require.Len(t, writes, 1)
					require.Equal(t, "torrents/setAutoManagement", writes[0].path)
					require.Equal(t, stepHashC, writes[0].form.Get("hashes"))
				case tc.conditions.ExportToInstance != nil:
					writes := target.recordedWrites()
					require.Len(t, writes, 1)
					require.Equal(t, "torrents/add", writes[0].path)
					require.Equal(t, "/target/solo", writes[0].form.Get("savepath"))
				case tc.conditions.TransferToInstance != nil:
					require.Equal(t, []string{stepHashC}, runner.hashes())
				}
				require.Len(t, live, 1)
				require.Equal(t, tc.action, live[0].Action)
				require.Equal(t, models.ActivityOutcomeSuccess, live[0].Outcome, live[0].Reason)
				if tc.conditions.AutoManagement != nil {
					checkItems(t, live[0])
				} else {
					require.Equal(t, stepHashC, live[0].Hash)
				}
			})
		})
	}
}
