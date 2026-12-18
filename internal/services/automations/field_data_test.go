// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestNeedsFor(t *testing.T) {
	t.Parallel()

	enabled := func(ac *models.ActionConditions) []*models.Automation {
		return []*models.Automation{{Enabled: true, Conditions: ac}}
	}
	onTag := func(field ConditionField) []*models.Automation {
		return enabled(&models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Condition: &RuleCondition{Field: field}}}})
	}
	scope := &RuleCondition{Field: FieldHardlinkScope}
	sorted := func(sorting *models.SortingConfig) []*models.Automation {
		return []*models.Automation{{Enabled: true, SortingConfig: sorting}}
	}

	tests := []struct {
		name  string
		rules []*models.Automation
		want  RuleNeeds
	}{
		{name: "HARDLINK_SCOPE", rules: onTag(FieldHardlinkScope), want: RuleNeeds{HardlinkScope: true}},
		{name: "HARDLINK_SCOPE_CROSS", rules: onTag(FieldHardlinkScopeCross), want: RuleNeeds{HardlinkCrossScope: true}},
		{name: "HAS_MISSING_FILES", rules: onTag(FieldHasMissingFiles), want: RuleNeeds{MissingFiles: true}},
		{name: "HAS_SKIPPED_FILES", rules: onTag(FieldHasSkippedFiles), want: RuleNeeds{SkippedFiles: true}},
		{name: "SEASON_PACK_STATUS", rules: onTag(FieldSeasonPackStatus), want: RuleNeeds{SeasonPack: true}},
		{name: "SEASON_PACK_STATUS_ANY_INSTANCE", rules: onTag(FieldSeasonPackStatusAnyInstance), want: RuleNeeds{SeasonPackAnyInstance: true}},
		{name: "EXISTS_ON_SAME_INSTANCE", rules: onTag(FieldExistsOnSameInstance), want: RuleNeeds{CrossMatch: CrossMatchNeeds{SameExists: true}}},
		{name: "SEEDING_ON_SAME_INSTANCE", rules: onTag(FieldSeedingOnSameInstance), want: RuleNeeds{CrossMatch: CrossMatchNeeds{SameSeeding: true}}},
		{name: "CROSS_SEED_TAGS", rules: onTag(FieldCrossSeedTags), want: RuleNeeds{CrossMatch: CrossMatchNeeds{SameTags: true}}},
		{name: "EXISTS_ON_OTHER_INSTANCE", rules: onTag(FieldExistsOnOtherInstance), want: RuleNeeds{CrossMatch: CrossMatchNeeds{OtherExists: true}}},
		{name: "SEEDING_ON_OTHER_INSTANCE", rules: onTag(FieldSeedingOnOtherInstance), want: RuleNeeds{CrossMatch: CrossMatchNeeds{OtherSeeding: true}}},
		{name: "FREE_SPACE", rules: onTag(FieldFreeSpace), want: RuleNeeds{FreeSpace: true}},
		{name: "TRACKER", rules: onTag(FieldTracker), want: RuleNeeds{TrackerNames: true, TrackerURLs: true}},
		{name: "TRACKERS", rules: onTag(FieldTrackers), want: RuleNeeds{TrackerNames: true, TrackerURLs: true}},
		{name: "TRACKER_STATUS", rules: onTag(FieldTrackerStatus), want: RuleNeeds{TrackerEntries: true}},
		{name: "TRACKER_MESSAGE", rules: onTag(FieldTrackerMessage), want: RuleNeeds{TrackerEntries: true}},
		{name: "NAME EXISTS_IN", rules: enabled(&models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Condition: &RuleCondition{Field: FieldName, Operator: OperatorExistsIn, Value: "movies"}}}}), want: RuleNeeds{CategoryExistsIn: true}},
		{name: "NAME CONTAINS_IN", rules: enabled(&models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Condition: &RuleCondition{Field: FieldName, Operator: OperatorContainsIn, Value: "movies"}}}}), want: RuleNeeds{CategoryContainsIn: true}},
		{name: "non-NAME EXISTS_IN does not need category index", rules: enabled(&models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Condition: &RuleCondition{Field: FieldCategory, Operator: OperatorExistsIn, Value: "movies"}}}})},
		{name: "a torrent-only field", rules: onTag(FieldName)},
		{
			name: "a field nested in a group",
			rules: enabled(&models.ActionConditions{Pause: &models.PauseAction{Enabled: true, Condition: &RuleCondition{
				Operator:   models.OperatorAnd,
				Conditions: []*RuleCondition{{Field: FieldName}, {Field: FieldFreeSpace}},
			}}}),
			want: RuleNeeds{FreeSpace: true},
		},

		{name: "speed limits", rules: enabled(&models.ActionConditions{SpeedLimits: &models.SpeedLimitAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "share limits", rules: enabled(&models.ActionConditions{ShareLimits: &models.ShareLimitsAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "pause", rules: enabled(&models.ActionConditions{Pause: &models.PauseAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "resume", rules: enabled(&models.ActionConditions{Resume: &models.ResumeAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "recheck", rules: enabled(&models.ActionConditions{Recheck: &models.RecheckAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "reannounce", rules: enabled(&models.ActionConditions{Reannounce: &models.ReannounceAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "delete", rules: enabled(&models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "legacy tag", rules: enabled(&models.ActionConditions{Tag: &models.TagAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "tags", rules: enabled(&models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Condition: scope}}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "category", rules: enabled(&models.ActionConditions{Category: &models.CategoryAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "move", rules: enabled(&models.ActionConditions{Move: &models.MoveAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true, CrossMatch: CrossMatchNeeds{SameContent: true}}},
		{name: "external program", rules: enabled(&models.ActionConditions{ExternalProgram: &models.ExternalProgramAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "auto management that turns ATM off", rules: enabled(&models.ActionConditions{AutoManagement: &models.AutoManagementAction{Enabled: false, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},
		{name: "export to instance", rules: enabled(&models.ActionConditions{ExportToInstance: &models.ExportToInstanceAction{Enabled: true, Condition: scope}}), want: RuleNeeds{HardlinkScope: true}},

		{name: "disabled action", rules: enabled(&models.ActionConditions{Pause: &models.PauseAction{Condition: scope}})},
		{name: "disabled rule", rules: []*models.Automation{{Conditions: &models.ActionConditions{Pause: &models.PauseAction{Enabled: true, Condition: scope}}}}},
		{name: "nil rule", rules: []*models.Automation{nil}},
		{
			name:  "simple sorting",
			rules: sorted(&models.SortingConfig{Type: models.SortingTypeSimple, Field: FieldHardlinkScopeCross}),
			want:  RuleNeeds{HardlinkCrossScope: true},
		},
		{
			name: "score field multiplier",
			rules: sorted(&models.SortingConfig{Type: models.SortingTypeScore, ScoreRules: []models.ScoreRule{{
				FieldMultiplier: &models.FieldMultiplierScoreRule{Field: FieldFreeSpace},
			}}}),
			want: RuleNeeds{FreeSpace: true},
		},
		{
			name: "score conditional",
			rules: sorted(&models.SortingConfig{Type: models.SortingTypeScore, ScoreRules: []models.ScoreRule{{
				Conditional: &models.ConditionalScoreRule{Condition: &RuleCondition{Field: FieldHasSkippedFiles}},
			}}}),
			want: RuleNeeds{SkippedFiles: true},
		},
		{
			name:  "include hardlinks",
			rules: enabled(&models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, IncludeHardlinks: true, Mode: DeleteModeWithFilesIncludeCrossSeeds}}),
			want:  RuleNeeds{HardlinkScope: true, CrossMatch: CrossMatchNeeds{SameContent: true, OtherShared: true}},
		},
		{
			name:  "include hardlinks outside the include-cross-seeds mode",
			rules: enabled(&models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, IncludeHardlinks: true, Mode: DeleteModeWithFiles}}),
		},
		{
			name:  "include hardlinks on a disabled delete",
			rules: enabled(&models.ActionConditions{Delete: &models.DeleteAction{IncludeHardlinks: true}}),
		},
		{
			name:  "hardlink signature grouping",
			rules: enabled(&models.ActionConditions{Category: &models.CategoryAction{Enabled: true, GroupID: GroupHardlinkSignature}}),
			want:  RuleNeeds{HardlinkSignature: true},
		},
		{
			name:  "tracker name in a move path",
			rules: enabled(&models.ActionConditions{Move: &models.MoveAction{Enabled: true, Path: "/data/{{.Tracker}}"}}),
			want:  RuleNeeds{TrackerNames: true, TrackerURLs: true, CrossMatch: CrossMatchNeeds{SameContent: true}},
		},
		{
			name:  "literal tracker folder in a move template",
			rules: enabled(&models.ActionConditions{Move: &models.MoveAction{Enabled: true, Path: "/Trackers/{{.Name}}"}}),
			want:  RuleNeeds{CrossMatch: CrossMatchNeeds{SameContent: true}},
		},
		{
			name:  "tracker domain as tag",
			rules: enabled(&models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, UseTrackerAsTag: true}}}),
			want:  RuleNeeds{TrackerURLs: true},
		},
		{
			name:  "tracker display name as tag",
			rules: enabled(&models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, UseTrackerAsTag: true, UseDisplayName: true}}}),
			want:  RuleNeeds{TrackerNames: true, TrackerURLs: true},
		},
		{
			name:  "tracker group on an action",
			rules: enabled(&models.ActionConditions{Category: &models.CategoryAction{Enabled: true, GroupID: GroupTrackerReleaseItem}}),
			want:  RuleNeeds{TrackerURLs: true},
		},
		{
			name: "custom tracker group in a condition",
			rules: enabled(&models.ActionConditions{
				Grouping: &models.GroupingConfig{Groups: []models.GroupDefinition{{ID: "site", Keys: []string{groupKeyTrackerDomain}}}},
				Tags:     []*models.TagAction{{Enabled: true, Condition: &RuleCondition{Field: models.FieldGroupSize, GroupID: "site"}}},
			}),
			want: RuleNeeds{TrackerURLs: true},
		},
		{
			name:  "preserve cross-seeds delete",
			rules: enabled(&models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeWithFilesPreserveCrossSeeds}}),
			want:  RuleNeeds{CrossMatch: CrossMatchNeeds{SameContent: true, OtherShared: true}},
		},
		{
			name:  "plain delete with files counts free space once per cross-seed group",
			rules: enabled(&models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeWithFiles, Condition: &RuleCondition{Field: FieldFreeSpace, Operator: models.OperatorLessThan, Value: "1"}}}),
			want:  RuleNeeds{FreeSpace: true, CrossMatch: CrossMatchNeeds{SameContent: true}},
		},
		{
			name:  "include cross-seeds delete with FREE_SPACE reads the groups of its claims",
			rules: enabled(&models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: DeleteModeWithFilesIncludeCrossSeeds, Condition: &RuleCondition{Field: FieldFreeSpace, Operator: models.OperatorLessThan, Value: "1"}}}),
			want:  RuleNeeds{FreeSpace: true, CrossMatch: CrossMatchNeeds{SameContent: true, OtherShared: true}},
		},
		{
			name:  "tag that includes cross-seeds",
			rules: enabled(&models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, IncludeCrossSeeds: true, Tags: []string{"x"}}}}),
			want:  RuleNeeds{CrossMatch: CrossMatchNeeds{SameContent: true}, TagCrossSeeds: true},
		},
		{
			name:  "category that blocks on cross-seeds",
			rules: enabled(&models.ActionConditions{Category: &models.CategoryAction{Enabled: true, BlockIfCrossSeedInCategories: []string{"keep"}}}),
			want:  RuleNeeds{CrossMatch: CrossMatchNeeds{SameContent: true}},
		},
		{
			name:  "needs of several rules add up",
			rules: append(onTag(FieldFreeSpace), onTag(FieldHasMissingFiles)...),
			want:  RuleNeeds{FreeSpace: true, MissingFiles: true},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			require.Equal(t, tt.want, NeedsFor(tt.rules))
		})
	}
}

func TestConditionDataKnown_NoContextIsUnknown(t *testing.T) {
	for field, spec := range ConditionFields {
		if spec.known != nil {
			require.False(t, conditionDataKnown(field, "hash", nil), field)
		}
	}
}

func TestCrossSeedFields_ConfirmedPositiveSurvivesUnreadCandidate(t *testing.T) {
	t.Parallel()
	torrent := qbt.Torrent{Hash: "source"}
	for _, confirmed := range []bool{false, true} {
		var matches map[string]struct{}
		if confirmed {
			matches = map[string]struct{}{torrent.Hash: {}}
		}
		ctx := &EvalContext{
			SameInstanceCrossSeedHashSet: matches, SameInstanceCrossSeedSeedingHashSet: matches,
			CrossInstanceHashSet: matches, CrossInstanceSeedingHashSet: matches,
			SameInstanceCrossSeedUnknown: map[string]struct{}{torrent.Hash: {}},
			CrossInstanceUnknown:         map[string]struct{}{torrent.Hash: {}},
		}
		for _, field := range []ConditionField{FieldExistsOnSameInstance, FieldSeedingOnSameInstance, FieldExistsOnOtherInstance, FieldSeedingOnOtherInstance} {
			for _, value := range []string{"true", "false"} {
				for _, negate := range []bool{false, true} {
					cond := &RuleCondition{Field: field, Operator: models.OperatorEqual, Value: value, Negate: negate}
					want := confirmed && ((value == "true") != negate)
					require.Equal(t, want, EvaluateConditionWithContext(cond, torrent, ctx, 0), "field=%s value=%s negate=%t confirmed=%t", field, value, negate, confirmed)
				}
			}
		}
		require.False(t, conditionDataKnown(FieldCrossSeedTags, torrent.Hash, ctx), "the tag set can still be incomplete")
		require.False(t, crossSeedGroupKnown(torrent, nil, ctx), "action safety still needs the unread candidate")
		ctx.SameInstanceCrossSeedSeedingHashSet = nil
		ctx.CrossInstanceSeedingHashSet = nil
		require.False(t, conditionDataKnown(FieldSeedingOnSameInstance, torrent.Hash, ctx), "confirmed existence does not prove seeding")
		require.False(t, conditionDataKnown(FieldSeedingOnOtherInstance, torrent.Hash, ctx))
	}
}
