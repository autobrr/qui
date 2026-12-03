// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"strconv"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

const sharedHash = "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a"

type globalRig struct {
	t         *testing.T
	svc       *Service
	db        *database.DB
	rules     *models.AutomationStore
	instances []int
	stubs     []*stubQbt
	notifier  *automationRecordingNotifier
}

func newGlobalRig(t *testing.T) *globalRig {
	t.Helper()
	torrent := []stubTorrent{{hash: sharedHash, name: "Some.Show.S01E01.1080p.WEB-GRP", tracker: "http://tracker.example.invalid/announce"}}
	first, _ := newWriteStub(t, torrent)
	second, _ := newWriteStub(t, torrent)
	svc, db, instanceIDs := newStubService(t, sharedFilesMatcher{}, first, second)
	svc.cfg.GlobalRules = true
	notifier := &automationRecordingNotifier{}
	svc.notifier = notifier
	return &globalRig{t: t, svc: svc, db: db, rules: models.NewAutomationStore(db), instances: instanceIDs, stubs: []*stubQbt{first, second}, notifier: notifier}
}

func (r *globalRig) save(owner models.RuleOwner, name string, conditions *models.ActionConditions) *models.Automation {
	r.t.Helper()
	conditions.SchemaVersion = "1"
	rule, err := r.rules.Create(r.t.Context(), &models.Automation{Owner: owner, Name: name, TrackerPattern: "*", Enabled: true, Notify: true, Conditions: conditions})
	require.NoError(r.t, err)
	return rule
}

func (r *globalRig) global(name string, conditions *models.ActionConditions) *models.Automation {
	return r.save(models.GlobalRuleOwner(), name, conditions)
}

func (r *globalRig) onInstance(instance int, name string, conditions *models.ActionConditions) *models.Automation {
	return r.save(models.InstanceRuleOwner(r.instances[instance]), name, conditions)
}

func (r *globalRig) run(instance int) {
	r.t.Helper()
	require.NoError(r.t, r.svc.applyForInstance(r.t.Context(), r.instances[instance], true))
}

func (r *globalRig) tick(instance int) {
	r.t.Helper()
	require.NoError(r.t, r.svc.applyForInstance(r.t.Context(), r.instances[instance], false))
}

func (r *globalRig) written(instance int, path, key string) []string {
	var values []string
	for _, write := range r.stubs[instance].recordedWrites() {
		if write.path == path {
			values = append(values, write.form.Get(key))
		}
	}
	return values
}

func (r *globalRig) activity(instance int) []*models.AutomationActivity {
	r.t.Helper()
	lines, err := models.NewAutomationActivityStore(r.db).ListByInstance(r.t.Context(), r.instances[instance], 100)
	require.NoError(r.t, err)
	return lines
}

func uploadLimit(kib int64) *models.ActionConditions {
	return &models.ActionConditions{SpeedLimits: &models.SpeedLimitAction{Enabled: true, UploadKiB: &kib}}
}

func moveTo(path string) *models.ActionConditions {
	return &models.ActionConditions{Move: &models.MoveAction{Enabled: true, Path: path}}
}

func deleteAbove(ratio string) *models.ActionConditions {
	return &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeKeepFiles,
		Condition: &models.RuleCondition{Field: FieldRatio, Operator: OperatorGreaterThan, Value: ratio}}}
}

func limitOf(kib int64) string {
	return strconv.FormatInt(kib*1024, 10)
}

func TestGlobalRulesRunOnEveryInstanceAndAnInstanceRuleBeatsThem(t *testing.T) {
	t.Run("speed limit, where the last rule wins", func(t *testing.T) {
		rig := newGlobalRig(t)
		rig.onInstance(0, "Instance limit", uploadLimit(200))
		rig.global("Global limit", uploadLimit(100))

		rig.run(0)
		rig.run(1)

		require.Equal(t, []string{limitOf(200)}, rig.written(0, "torrents/setUploadLimit", "limit"))
		require.Equal(t, []string{limitOf(100)}, rig.written(1, "torrents/setUploadLimit", "limit"))
	})

	t.Run("move, where the first match wins", func(t *testing.T) {
		rig := newGlobalRig(t)
		rig.global("Global move", moveTo("/data/global"))
		rig.global("Second Global move", moveTo("/data/second-global"))
		rig.onInstance(0, "Instance move", moveTo("/data/instance"))

		rig.run(0)
		rig.run(1)

		require.Equal(t, []string{"/data/instance"}, rig.written(0, "torrents/setLocation", "location"))
		require.Equal(t, []string{"/data/global"}, rig.written(1, "torrents/setLocation", "location"))
	})

	t.Run("move, where an instance rule whose torrent is in place keeps it there", func(t *testing.T) {
		rig := newGlobalRig(t)
		rig.global("Global move", moveTo("/data/global"))
		rig.onInstance(0, "Instance move", moveTo("/data/old"))

		rig.run(0)
		rig.run(1)

		require.Empty(t, rig.written(0, "torrents/setLocation", "location"))
		require.Equal(t, []string{"/data/global"}, rig.written(1, "torrents/setLocation", "location"))
	})

	t.Run("an instance delete rule claims the torrent first", func(t *testing.T) {
		rig := newGlobalRig(t)
		rig.global("Global delete", deleteAbove("1"))
		instanceRule := rig.onInstance(0, "Instance delete", deleteAbove("1"))

		rig.run(0)

		deleted := deletedLines(rig.activity(0))
		require.Len(t, deleted, 1)
		require.Equal(t, instanceRule.ID, *deleted[0].RuleID)
		require.False(t, deleted[0].RuleGlobal)
	})
}

func TestAnInstanceMoveRuleThatBlocksForACrossSeedHoldsTheTorrentAgainstAGlobalMove(t *testing.T) {
	torrents := []qbt.Torrent{
		{Hash: "a", Name: "source", SavePath: "/data/downloads", ContentPath: "/data/downloads/contents", Ratio: 2.5},
		{Hash: "b", Name: "cross-seed", SavePath: "/data/downloads", ContentPath: "/data/downloads/contents", Ratio: 2.0},
	}
	global := &models.Automation{ID: 1, Owner: models.GlobalRuleOwner(), Enabled: true, TrackerPattern: "*",
		Conditions: &models.ActionConditions{SchemaVersion: "1", Move: &models.MoveAction{Enabled: true, Path: "/data/global"}}}
	instanceRule := &models.Automation{ID: 2, Owner: models.InstanceRuleOwner(1), Enabled: true, TrackerPattern: "*",
		Conditions: &models.ActionConditions{SchemaVersion: "1", Move: &models.MoveAction{Enabled: true, Path: "/data/archive", BlockIfCrossSeed: true,
			Condition: &models.RuleCondition{Field: models.FieldRatio, Operator: models.OperatorGreaterThan, Value: "2.0"}}}}

	evalCtx := &EvalContext{SameInstanceContentByHash: sharingByContentPath(torrents)}
	rules := orderRun([]*models.Automation{instanceRule, global}).lastWins
	states := processTorrents(torrentRefs(torrents), rules, evalCtx, buildCrossSeedGroups(torrentRefs(torrents), evalCtx), noSkipWindow(rules...), nil, nil)

	if state := states["a"]; state != nil {
		require.False(t, state.shouldMove, "the instance rule matches the torrent, so the Global move does not run")
	}
	require.True(t, states["b"].shouldMove, "the instance rule does not match the cross-seed, so the Global move runs on it")
	require.Equal(t, "/data/global", states["b"].movePath)
}

func TestAnInstanceMoveRuleHoldsTheCrossSeedsOfItsTorrentAgainstAGlobalMove(t *testing.T) {
	for _, groupID := range []string{"", GroupCrossSeedContentSavePath} {
		t.Run("group "+groupID, func(t *testing.T) {
			stub, sharing := newWriteStub(t, []stubTorrent{
				{hash: "aa00000000000000000000000000000000000000", name: "Some.Show.S01E01.1080p.WEB-GRP", tags: "keep", tracker: "http://tracker.example.invalid/announce"},
				{hash: "bb00000000000000000000000000000000000000", name: "Some.Show.S01E01.1080p.WEB-GRP", tracker: "http://other.example.invalid/announce"},
			})
			svc, db, instanceIDs := newStubService(t, sharedFilesMatcher{sharing: sharing}, stub)
			svc.cfg.GlobalRules = true
			rig := &globalRig{t: t, svc: svc, db: db, rules: models.NewAutomationStore(db), instances: instanceIDs, stubs: []*stubQbt{stub}}
			global := moveTo("/data/global")
			global.Move.GroupID = groupID
			rig.global("Global move", global)
			keep := moveTo("/data/old")
			keep.Move.Condition = &models.RuleCondition{Field: FieldTags, Operator: OperatorContains, Value: "keep"}
			rig.onInstance(0, "Instance move", keep)

			rig.run(0)

			require.Empty(t, rig.written(0, "torrents/setLocation", "location"), "the cross-seed shares the files of the held torrent, so the Global move does not take it either")
		})
	}
}

func TestAnInstancePauseOrResumeRuleBeatsAGlobalOne(t *testing.T) {
	running := qbt.Torrent{Hash: "a", Name: "running", State: qbt.TorrentStateUploading}
	stopped := qbt.Torrent{Hash: "b", Name: "stopped", State: qbt.TorrentStateStoppedUp}
	torrents := []qbt.Torrent{running, stopped}
	rule := func(id int, owner models.RuleOwner, conditions *models.ActionConditions) *models.Automation {
		conditions.SchemaVersion = "1"
		return &models.Automation{ID: id, Owner: owner, Enabled: true, TrackerPattern: "*", Conditions: conditions}
	}
	pause := &models.ActionConditions{Pause: &models.PauseAction{Enabled: true}}
	resume := &models.ActionConditions{Resume: &models.ResumeAction{Enabled: true}}

	for _, tc := range []struct {
		name            string
		rules           []*models.Automation
		pauses, resumes []string
	}{
		{"Global pause, instance resume", []*models.Automation{rule(1, models.GlobalRuleOwner(), pause), rule(2, models.InstanceRuleOwner(1), resume)}, nil, []string{stopped.Hash}},
		{"Global resume, instance pause", []*models.Automation{rule(1, models.GlobalRuleOwner(), resume), rule(2, models.InstanceRuleOwner(1), pause)}, []string{running.Hash}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rules := orderRun(tc.rules).lastWins
			states := processTorrents(torrentRefs(torrents), rules, &EvalContext{}, nil, noSkipWindow(rules...), nil, nil)
			var pauses, resumes []string
			for hash, state := range states {
				if state.shouldPause {
					pauses = append(pauses, hash)
				}
				if state.shouldResume {
					resumes = append(resumes, hash)
				}
			}
			require.Equal(t, tc.pauses, pauses)
			require.Equal(t, tc.resumes, resumes)
		})
	}
}

func TestAGlobalRuleRunsOnItsOwnIntervalOnEachInstance(t *testing.T) {
	rig := newGlobalRig(t)
	rule := rig.global("Global limit", uploadLimit(100))

	rig.tick(0)
	rig.tick(1)
	require.Equal(t, []string{limitOf(100)}, rig.written(0, "torrents/setUploadLimit", "limit"))
	require.Equal(t, []string{limitOf(100)}, rig.written(1, "torrents/setUploadLimit", "limit"), "a run on the first instance does not use up the interval of the second")

	ranAt := rig.svc.lastRuleRun[ruleKey{rig.instances[0], rule.ID}]
	require.NotZero(t, ranAt)
	rig.tick(0)
	require.Equal(t, ranAt, rig.svc.lastRuleRun[ruleKey{rig.instances[0], rule.ID}], "the rule waits for its interval on the instance where it ran")
}

func TestADeleteByAnyRuleWinsOverTheOtherActions(t *testing.T) {
	for _, tc := range []struct {
		name    string
		prepare func(rig *globalRig)
	}{
		{"a Global delete over an instance speed limit", func(rig *globalRig) {
			rig.global("Global delete", deleteAbove("1"))
			rig.onInstance(0, "Instance limit", uploadLimit(200))
		}},
		{"an instance delete over a Global speed limit", func(rig *globalRig) {
			rig.global("Global limit", uploadLimit(100))
			rig.onInstance(0, "Instance delete", deleteAbove("1"))
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newGlobalRig(t)
			tc.prepare(rig)

			rig.run(0)

			require.Equal(t, []string{sharedHash}, rig.written(0, "torrents/delete", "hashes"))
			require.Empty(t, rig.written(0, "torrents/setUploadLimit", "limit"))
		})
	}
}

func TestADeleteStartsTheSkipWindowForGlobalAndInstanceRules(t *testing.T) {
	for _, tc := range []struct {
		name    string
		prepare func(rig *globalRig)
	}{
		{"a Global delete, then an instance limit", func(rig *globalRig) {
			rig.global("Global delete", deleteAbove("1"))
			rig.onInstance(0, "Instance limit", uploadLimit(200))
		}},
		{"an instance delete, then a Global limit", func(rig *globalRig) {
			rig.onInstance(0, "Instance delete", deleteAbove("1"))
			rig.global("Global limit", uploadLimit(100))
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newGlobalRig(t)
			tc.prepare(rig)
			rig.run(0)
			require.Len(t, rig.written(0, "torrents/delete", "hashes"), 1)

			deletes, err := rig.rules.List(t.Context(), models.InstanceRuleOwner(rig.instances[0]))
			require.NoError(t, err)
			global, err := rig.rules.List(t.Context(), models.GlobalRuleOwner())
			require.NoError(t, err)
			for _, rule := range append(deletes, global...) {
				if rule.Conditions.Delete != nil {
					require.NoError(t, rig.rules.Delete(t.Context(), rule.Owner, rule.ID))
				}
			}

			rig.run(0)

			require.Empty(t, rig.written(0, "torrents/setUploadLimit", "limit"), "the torrent stays in the Skip window of its instance")
		})
	}
}

func TestActivityAndNotificationsMarkAGlobalRule(t *testing.T) {
	rig := newGlobalRig(t)
	global := rig.global("Remove finished", deleteAbove("1"))

	rig.run(0)

	deleted := deletedLines(rig.activity(0))
	require.Len(t, deleted, 1)
	require.Equal(t, global.ID, *deleted[0].RuleID)
	require.Equal(t, "Remove finished", deleted[0].RuleName)
	require.True(t, deleted[0].RuleGlobal)

	events := rig.notifier.Events()
	require.Len(t, events, 1)
	require.Equal(t, rig.instances[0], events[0].InstanceID)
	require.Equal(t, "Remove finished (Global)", events[0].Automations.Rules[0].RuleName)
	require.Contains(t, events[0].Message, "Remove finished (Global)")

	require.NoError(t, rig.rules.Delete(t.Context(), models.GlobalRuleOwner(), global.ID))
	require.True(t, deletedLines(rig.activity(0))[0].RuleGlobal, "a deleted rule does not relabel its lines")
}

func TestWithGlobalRulesOffTheRunBuildsNoGlobalPart(t *testing.T) {
	rig := newGlobalRig(t)
	rig.svc.cfg.GlobalRules = false
	rig.global("Global limit", uploadLimit(100))
	rig.global("Global move", moveTo("/data/global"))
	rig.onInstance(0, "Instance limit", uploadLimit(200))

	rig.run(0)
	rig.run(1)

	require.Equal(t, []string{limitOf(200)}, rig.written(0, "torrents/setUploadLimit", "limit"))
	require.Empty(t, rig.written(0, "torrents/setLocation", "location"))
	require.Empty(t, rig.stubs[1].recordedWrites())

	list, err := rig.svc.ListPendingDeletes(t.Context(), rig.instances[0])
	require.NoError(t, err)
	require.Empty(t, list.Rules)
}

func TestOneHashOnTwoInstancesWaitsOncePerInstance(t *testing.T) {
	rig := newGlobalRig(t)
	for _, stub := range rig.stubs {
		stub.webAPIVersion = webAPIQbit52
	}
	health := &fakeTrackerHealth{snapshot: qbittorrent.NewTrackerHealthSnapshotWithSince(
		map[string]qbittorrent.TrackerHealth{sharedHash: qbittorrent.TrackerHealthUnregistered},
		map[string]time.Time{sharedHash: waitTestNow.Add(-time.Hour)})}
	rig.svc.trackerHealth = health
	rig.svc.clock = func() time.Time { return waitTestNow }
	pending := models.NewPendingDeleteStore(rig.db)
	rig.svc.SetPendingDeleteStore(pending)
	wait := int((48 * time.Hour).Seconds())
	rule := rig.global("Unregistered", &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeKeepFiles,
		UnregisteredWaitSeconds: &wait, Condition: unregisteredIs("true")}})

	rig.run(0)
	rig.run(1)

	for i, instanceID := range rig.instances {
		rows, err := pending.ListPendingDeletes(t.Context(), instanceID)
		require.NoError(t, err)
		require.Len(t, rows, 1, "instance %d", i)
		require.Equal(t, rule.ID, rows[0].RuleID)
		require.Equal(t, sharedHash, rows[0].Hash)

		list, err := rig.svc.ListPendingDeletes(t.Context(), instanceID)
		require.NoError(t, err)
		require.Len(t, list.Rules, 1)
		require.Equal(t, rule.ID, list.Rules[0].RuleID)
	}
	require.Empty(t, rig.written(0, "torrents/delete", "hashes"))
}

func TestOrderRunKeepsAListWithoutGlobalRules(t *testing.T) {
	rules := []*models.Automation{
		{ID: 3, SortOrder: 2, Owner: models.InstanceRuleOwner(1)},
		{ID: 1, SortOrder: 1, Owner: models.InstanceRuleOwner(1)},
		{ID: 2, SortOrder: 1, Owner: models.InstanceRuleOwner(1)},
	}
	order := orderRun(rules)
	require.Equal(t, rules, order.lastWins)
	require.Equal(t, rules, order.firstWins)
	require.Equal(t, map[int]int{3: 0, 1: 1, 2: 2}, order.pos)
}

func TestTheCrossSeedTagStepReadsTheCombinedOrder(t *testing.T) {
	removeRule := tagExpansionRule(&models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeRemove, IncludeCrossSeeds: true})
	removeRule.ID, removeRule.Name, removeRule.SortOrder = 1, "Instance remove", 1
	removeRule.Owner = models.InstanceRuleOwner(1)
	addRule := tagExpansionRule(&models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeAdd, IncludeCrossSeeds: true})
	addRule.ID, addRule.Name, addRule.SortOrder = 2, "Global add", 9
	addRule.Owner = models.GlobalRuleOwner()
	removeRef := ruleRef{id: removeRule.ID, name: removeRule.Name}
	addRef := ruleRef{id: addRule.ID, name: addRule.Name}

	for _, order := range [][]*models.Automation{{removeRule, addRule}, {addRule, removeRule}} {
		torrents := []qbt.Torrent{
			{Hash: "a-trigger", SavePath: "/data", ContentPath: "/data/show"},
			{Hash: "z-trigger", SavePath: "/data", ContentPath: "/data/show", Tags: "managed"},
			{Hash: "m-sibling", SavePath: "/data", ContentPath: "/data/show", Tags: "managed"},
		}
		states := map[string]*torrentDesiredState{
			"a-trigger": {hash: "a-trigger", currentTags: map[string]struct{}{}, tagActions: map[string]string{"managed": "add"},
				tagRuleByTag: map[string]ruleRef{"managed": addRef}, tagExpandByTag: map[string]tagExpandIntent{"managed": {rule: addRef, action: "add"}}},
			"z-trigger": {hash: "z-trigger", currentTags: parseTorrentTags("managed"), tagActions: map[string]string{"managed": "remove"},
				tagRuleByTag: map[string]ruleRef{"managed": removeRef}, tagExpandByTag: map[string]tagExpandIntent{"managed": {rule: removeRef, action: "remove"}}},
		}

		expandTagStatesForCrossSeeds(states, orderRun(order), crossSeedGroupsForTest(torrents))

		require.Equal(t, "remove", states["m-sibling"].tagActions["managed"], "the instance rule runs after the Global rule, whatever their stored positions")
		require.Equal(t, removeRef, states["m-sibling"].tagRuleByTag["managed"])
	}
}

func TestAnInstanceTagRuleForTheCrossSeedsBeatsAGlobalTagRuleOnASibling(t *testing.T) {
	for _, tc := range []struct {
		name          string
		addOwner      models.RuleOwner
		siblingAction string
	}{
		{"instance add beats Global remove", models.InstanceRuleOwner(1), ""},
		{"Global add does not beat Global remove", models.GlobalRuleOwner(), "remove"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			globalRemove := tagExpansionRule(&models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeRemove})
			globalRemove.ID, globalRemove.Name, globalRemove.Owner = 1, "Global remove", models.GlobalRuleOwner()
			add := tagExpansionRule(&models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeAdd, IncludeCrossSeeds: true})
			add.ID, add.Name, add.Owner = 2, "Add", tc.addOwner
			removeRef := ruleRef{id: globalRemove.ID, name: globalRemove.Name}
			addRef := ruleRef{id: add.ID, name: add.Name}

			torrents := []qbt.Torrent{
				{Hash: "a-trigger", SavePath: "/data", ContentPath: "/data/show"},
				{Hash: "m-sibling", SavePath: "/data", ContentPath: "/data/show", Tags: "managed"},
			}
			states := map[string]*torrentDesiredState{
				"a-trigger": {hash: "a-trigger", currentTags: map[string]struct{}{}, tagActions: map[string]string{"managed": "add"},
					tagRuleByTag: map[string]ruleRef{"managed": addRef}, tagExpandByTag: map[string]tagExpandIntent{"managed": {rule: addRef, action: "add"}}},
				"m-sibling": {hash: "m-sibling", currentTags: parseTorrentTags("managed"), tagActions: map[string]string{"managed": "remove"},
					tagRuleByTag: map[string]ruleRef{"managed": removeRef}},
			}

			expandTagStatesForCrossSeeds(states, orderRun([]*models.Automation{globalRemove, add}), crossSeedGroupsForTest(torrents))

			require.Equal(t, tc.siblingAction, states["m-sibling"].tagActions["managed"])
		})
	}
}

func deletedLines(lines []*models.AutomationActivity) []*models.AutomationActivity {
	var deleted []*models.AutomationActivity
	for _, line := range lines {
		if line.Action == models.ActivityActionDeletedCondition {
			deleted = append(deleted, line)
		}
	}
	return deleted
}
