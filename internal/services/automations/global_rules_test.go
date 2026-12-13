// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"slices"
	"strconv"
	"strings"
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
	require.NoError(r.t, r.svc.applyForInstance(r.t.Context(), &models.Instance{ID: r.instances[instance]}, true))
}

func (r *globalRig) tick(instance int) {
	r.t.Helper()
	require.NoError(r.t, r.svc.applyForInstance(r.t.Context(), &models.Instance{ID: r.instances[instance]}, false))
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

func newCrossSeedRig(t *testing.T, keptCategory string) *globalRig {
	t.Helper()
	stub, sharing := newWriteStub(t, []stubTorrent{
		{hash: "aa00000000000000000000000000000000000000", name: "Some.Show.S01E01.1080p.WEB-GRP", tags: "keep", tracker: "http://tracker.example.invalid/announce"},
		{hash: "bb00000000000000000000000000000000000000", name: "Some.Show.S01E01.1080p.WEB-GRP", tracker: "http://other.example.invalid/announce"},
	})
	stub.mu.Lock()
	stub.torrents = strings.Replace(stub.torrents, `"tags":"keep"`, `"tags":"keep","category":"`+keptCategory+`"`, 1)
	stub.mu.Unlock()
	svc, db, instanceIDs := newStubService(t, sharedFilesMatcher{sharing: sharing}, stub)
	return &globalRig{t: t, svc: svc, db: db, rules: models.NewAutomationStore(db), instances: instanceIDs, stubs: []*stubQbt{stub}}
}

var onlyTheKeptTorrent = &models.RuleCondition{Field: FieldTags, Operator: OperatorContains, Value: "keep"}

func TestAnInstanceMoveRuleHoldsTheCrossSeedsOfItsTorrentAgainstAGlobalMove(t *testing.T) {
	for _, groupID := range []string{"", GroupCrossSeedContentSavePath} {
		t.Run("group "+groupID, func(t *testing.T) {
			rig := newCrossSeedRig(t, "")
			global := moveTo("/data/global")
			global.Move.GroupID = groupID
			rig.global("Global move", global)
			keep := moveTo("/data/old")
			keep.Move.Condition = onlyTheKeptTorrent
			rig.onInstance(0, "Instance move", keep)

			rig.run(0)

			require.Empty(t, rig.written(0, "torrents/setLocation", "location"), "the cross-seed shares the files of the held torrent, so the Global move does not take it either")
		})
	}
}

func TestAnInstanceCategoryRuleForTheCrossSeedsBeatsAGlobalCategoryRule(t *testing.T) {
	const kept, sibling = "aa00000000000000000000000000000000000000", "bb00000000000000000000000000000000000000"
	for _, tc := range []struct {
		name, keptCategory string
		want               []string
	}{
		{"the torrent changes category", "", []string{kept, sibling}},
		{"the torrent already has the category", "archive", []string{sibling}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rig := newCrossSeedRig(t, tc.keptCategory)
			rig.global("Global category", &models.ActionConditions{Category: &models.CategoryAction{Enabled: true, Category: "default"}})
			rig.onInstance(0, "Instance category", &models.ActionConditions{Category: &models.CategoryAction{Enabled: true, Category: "archive",
				IncludeCrossSeeds: true, Condition: onlyTheKeptTorrent}})

			rig.run(0)

			categories := map[string][]string{}
			for _, write := range rig.stubs[0].recordedWrites() {
				if write.path == "torrents/setCategory" {
					categories[write.form.Get("category")] = append(categories[write.form.Get("category")], strings.Split(write.form.Get("hashes"), "|")...)
				}
			}
			for _, hashes := range categories {
				slices.Sort(hashes)
			}
			require.Equal(t, map[string][]string{"archive": tc.want}, categories)
		})
	}
}

func TestAnInstanceTagRuleOnASiblingBeatsAnInstanceTagRuleForTheCrossSeedsAfterAGlobalRule(t *testing.T) {
	torrents := []qbt.Torrent{
		{Hash: "t", Name: "trigger", SavePath: "/data", ContentPath: "/data/show"},
		{Hash: "s", Name: "sibling", SavePath: "/data", ContentPath: "/data/show", Tags: "managed"},
	}
	named := func(name string) *models.RuleCondition {
		return &models.RuleCondition{Field: FieldName, Operator: OperatorEqual, Value: name}
	}
	tagRule := func(id int, owner models.RuleOwner, action *models.TagAction) *models.Automation {
		rule := tagExpansionRule(action)
		rule.ID, rule.Owner = id, owner
		return rule
	}
	rules := orderRun([]*models.Automation{
		tagRule(1, models.GlobalRuleOwner(), &models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeRemove}),
		tagRule(2, models.InstanceRuleOwner(1), &models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeRemove, Condition: named("sibling")}),
		tagRule(3, models.InstanceRuleOwner(1), &models.TagAction{Enabled: true, Tags: []string{"managed"}, Mode: models.TagModeAdd, IncludeCrossSeeds: true, Condition: named("trigger")}),
	})
	evalCtx := &EvalContext{SameInstanceContentByHash: sharingByContentPath(torrents)}
	crossSeeds := buildCrossSeedGroups(torrentRefs(torrents), evalCtx)
	states := processTorrents(torrentRefs(torrents), rules.lastWins, evalCtx, crossSeeds, noSkipWindow(rules.lastWins...), nil, nil)

	expandTagStatesForCrossSeeds(states, rules, crossSeeds)

	require.Equal(t, "remove", states["s"].tagActions["managed"], "the sibling's own instance rule beats the instance rule of its cross-seed, as without Global rules")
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
	rig.svc.cfg.InstanceSelection = true
	other := rig.global("Other rule", rule.Conditions)
	rig.run(1)
	instance, err := rig.svc.instanceStore.Get(t.Context(), rig.instances[1])
	require.NoError(t, err)
	rule.InstanceSelection = models.InstanceSelection{Mode: models.SelectExcept, Instances: []models.InstanceReference{{Key: instance.SelectionKey}}}
	_, err = rig.rules.Update(t.Context(), rule)
	require.NoError(t, err)
	rows, err := pending.ListPendingDeletes(t.Context(), instance.ID)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	require.Equal(t, other.ID, rows[0].RuleID)
	stale := rows[0]
	stale.RuleID = rule.ID
	require.ErrorIs(t, pending.ApplyPendingDeletes(t.Context(), instance.ID, models.PendingDeleteChange{Put: []models.PendingDelete{stale}}), models.ErrPendingDeleteRuleChanged)
	rows, err = pending.ListPendingDeletes(t.Context(), rig.instances[0])
	require.NoError(t, err)
	require.Equal(t, []models.PendingDelete{stale}, rows)
	rule.InstanceSelection = models.InstanceSelection{Mode: models.SelectAll}
	_, err = rig.rules.Update(t.Context(), rule)
	require.NoError(t, err)
	rig.svc.clock = func() time.Time { return waitTestNow.Add(time.Hour) }
	rig.run(1)
	rows, err = pending.ListPendingDeletes(t.Context(), instance.ID)
	require.NoError(t, err)
	require.Contains(t, rows, stale)
	require.Equal(t, waitTestNow.Add(-time.Hour), stale.UnregisteredSince)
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
