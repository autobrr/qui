// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"maps"
	"slices"
	"strings"

	"github.com/autobrr/qui/internal/models"
)

type RuleNeeds struct {
	HardlinkScope         bool
	HardlinkCrossScope    bool
	HardlinkSignature     bool
	MissingFiles          bool
	SkippedFiles          bool
	CrossMatch            CrossMatchNeeds
	TagCrossSeeds         bool
	SeasonPack            bool
	SeasonPackAnyInstance bool
	FreeSpace             bool
	TrackerNames          bool
	SavePaths             bool
	TrackerURLs           bool
	TrackerEntries        bool
	CategoryExistsIn      bool
	CategoryContainsIn    bool
}

func needTrackerNames(n *RuleNeeds) { n.TrackerNames, n.TrackerURLs = true, true }

func needTrackerEntries(n *RuleNeeds) { n.TrackerEntries = true }

func sameInstanceCrossSeedKnown(ctx *EvalContext, hash string) bool {
	_, unknown := ctx.SameInstanceCrossSeedUnknown[hash]
	return !unknown
}

func otherInstanceCrossSeedKnown(ctx *EvalContext, hash string) bool {
	_, unknown := ctx.CrossInstanceUnknown[hash]
	return !unknown
}

func fieldsWhere(keep func(spec FieldSpec) bool) []ConditionField {
	var fields []ConditionField
	for _, field := range slices.Sorted(maps.Keys(ConditionFields)) {
		if keep(ConditionFields[field]) {
			fields = append(fields, field)
		}
	}
	return fields
}

var crossSeedFactFields = fieldsWhere(func(spec FieldSpec) bool { return spec.crossSeedFact })

var ruleGroupFields = fieldsWhere(func(spec FieldSpec) bool { return spec.ruleGroup })

func isRuleGroupField(field ConditionField) bool { return slices.Contains(ruleGroupFields, field) }

type knownField struct {
	field           ConditionField
	trustedIdentity bool
	read            bool
	crossSeedFact   bool
	known           func(ctx *EvalContext, hash string) bool
	confirmed       func(ctx *EvalContext) map[string]struct{}
}

var knownFields = func() []knownField {
	names := fieldsWhere(func(spec FieldSpec) bool { return spec.known != nil })
	fields := make([]knownField, 0, len(names))
	for _, field := range names {
		spec := ConditionFields[field]
		fields = append(fields, knownField{
			field:           field,
			trustedIdentity: spec.Requires == RequiresLocalAccess,
			read:            spec.Requires == RequiresFilesystemAccess,
			crossSeedFact:   spec.crossSeedFact,
			known:           spec.known,
			confirmed:       spec.confirmed,
		})
	}
	return fields
}()

func conditionDataKnown(field ConditionField, hash string, ctx *EvalContext) bool {
	for i := range knownFields {
		if knownFields[i].field == field {
			return knownFields[i].knownFor(hash, ctx)
		}
	}
	return true
}

func (f *knownField) knownFor(hash string, ctx *EvalContext) bool {
	if ctx == nil ||
		f.trustedIdentity && !ctx.InstanceHasTrustedIdentity ||
		f.read && !ctx.InstanceCanRead {
		return false
	}
	if f.crossSeedFact {
		ctx.crossSeeds.askFacts(hash)
	}
	if f.known(ctx, hash) {
		return true
	}
	if f.confirmed == nil {
		return false
	}
	_, matched := f.confirmed(ctx)[hash]
	return matched
}

func NeedsFor(rules []*models.Automation) RuleNeeds {
	var needs RuleNeeds
	for _, rule := range rules {
		if rule == nil || !rule.Enabled {
			continue
		}
		for c := range rule.Conditions.Conditions() {
			if c.Enabled {
				needs.addTree(c.Condition)
			}
		}
		needs.addSorting(rule.SortingConfig)
		needs.addTrackers(rule)
		if ruleUsesHardlinkSignatureGrouping(rule) {
			needs.HardlinkSignature = true
		}
		if ac := rule.Conditions; ac != nil {
			if del := ac.Delete; del != nil && del.Enabled && del.IncludeHardlinks && del.Mode == DeleteModeWithFilesIncludeCrossSeeds {
				needs.HardlinkScope = true
			}
			if ruleTemplatesUseSavePaths(ac) {
				needs.SavePaths = true
			}
			needs.addCrossSeedActions(ac)
		}
	}
	return needs
}

func (n *RuleNeeds) addTrackers(rule *models.Automation) {
	if rule.TrackerPattern != "" && rule.TrackerPattern != "*" {
		n.TrackerURLs = true
	}
	ac := rule.Conditions
	if ac == nil {
		return
	}
	if ruleTemplatesUseTrackerName(ac) {
		needTrackerNames(n)
	}
	for _, tag := range ac.TagActions() {
		if tag != nil && tag.Enabled && tag.UseTrackerAsTag {
			n.TrackerURLs = true
			n.TrackerNames = n.TrackerNames || tag.UseDisplayName
		}
	}
	if !n.TrackerURLs && ruleUsesTrackerGroup(rule) {
		n.TrackerURLs = true
	}
}

func (n *RuleNeeds) addCrossSeedActions(ac *models.ActionConditions) {
	if deleteKeepsFilesForOtherInstances(ac.Delete) {
		n.CrossMatch.SameContent = true
		n.CrossMatch.OtherShared = true
	}
	if del := ac.Delete; del != nil && del.Enabled && del.Mode == DeleteModeWithFiles && ConditionUsesField(del.Condition, FieldFreeSpace) {
		n.CrossMatch.SameContent = true
	}
	if move := ac.Move; move != nil && move.Enabled {
		n.CrossMatch.SameContent = true
	}
	if categoryActionOf(ac.Category).readsCrossSeedGroups() {
		n.CrossMatch.SameContent = true
	}
	if tagsIncludeCrossSeeds(ac) {
		n.CrossMatch.SameContent = true
		n.TagCrossSeeds = true
	}
}

func tagsIncludeCrossSeeds(ac *models.ActionConditions) bool {
	for _, tag := range ac.TagActions() {
		if tag != nil && tag.Enabled && tag.IncludeCrossSeeds && !tag.UseTrackerAsTag {
			return true
		}
	}
	return false
}

func deleteKeepsFilesForOtherInstances(del *models.DeleteAction) bool {
	return del != nil && del.Enabled &&
		(del.Mode == DeleteModeWithFilesPreserveCrossSeeds || del.Mode == DeleteModeWithFilesIncludeCrossSeeds)
}

type hardlinkUse struct {
	single bool
	cross  bool
}

func deleteUsesHardlinkData(rule *models.Automation) hardlinkUse {
	if rule == nil || rule.Conditions == nil || rule.Conditions.Delete == nil {
		return hardlinkUse{}
	}
	deleteOnly := *rule
	deleteOnly.Enabled = true
	deleteOnly.Conditions = &models.ActionConditions{Delete: rule.Conditions.Delete}
	needs := NeedsFor([]*models.Automation{&deleteOnly})
	return hardlinkUse{
		single: rule.Conditions.Delete.IncludeHardlinks || needs.HardlinkScope || ruleUsesHardlinkSignatureGrouping(rule),
		cross:  needs.HardlinkCrossScope,
	}
}

func previewNeeds(rule *models.Automation) RuleNeeds {
	enabled := *rule
	enabled.Enabled = true
	return NeedsFor([]*models.Automation{&enabled})
}

func (n *RuleNeeds) addField(field ConditionField) {
	if need := ConditionFields[field].need; need != nil {
		need(n)
	}
}

func (n *RuleNeeds) addTree(cond *RuleCondition) {
	if cond == nil {
		return
	}
	n.addField(cond.Field)
	if cond.Field == FieldName {
		switch cond.Operator {
		case OperatorExistsIn:
			n.CategoryExistsIn = true
		case OperatorContainsIn:
			n.CategoryContainsIn = true
		default:
		}
	}
	for _, child := range cond.Conditions {
		n.addTree(child)
	}
}

func (n *RuleNeeds) addSorting(config *models.SortingConfig) {
	if config == nil {
		return
	}
	switch config.Type {
	case models.SortingTypeSimple:
		n.addField(config.Field)
	case models.SortingTypeScore:
		for _, rule := range config.ScoreRules {
			if rule.FieldMultiplier != nil {
				n.addField(rule.FieldMultiplier.Field)
			}
			if rule.Conditional != nil {
				n.addTree(rule.Conditional.Condition)
			}
		}
	}
}

func ruleTemplatesUseTrackerName(ac *models.ActionConditions) bool {
	usesTracker := func(path string) bool {
		if !strings.Contains(path, templateOpening) || !strings.Contains(path, "Tracker") {
			return false
		}
		tmpl, err := parsePathTemplate(path)
		if err != nil {
			return false
		}
		other := []string{"Name", "Hash", "Category", "IsolationFolderName", categorySavePathVariable, defaultSavePathVariable, currentSavePathVariable}
		return !templateShowsOnly(tmpl.Root, other)
	}
	if move := ac.Move; move != nil && move.Enabled && usesTracker(move.Path) {
		return true
	}
	if export := ac.ExportToInstance; export != nil && export.Enabled && usesTracker(export.SavePath) {
		return true
	}
	transfer := ac.TransferToInstance
	return transfer != nil && transfer.Enabled && usesTracker(transfer.SavePath)
}

func ruleUsesTrackerGroup(rule *models.Automation) bool {
	ac := rule.Conditions
	usesTracker := func(id string) bool {
		def := groupDefinition(ac.Grouping, strings.TrimSpace(id))
		return def != nil && containsKey(def.Keys, groupKeyTrackerDomain)
	}
	if ac.Grouping != nil && usesTracker(ac.Grouping.DefaultGroupID) {
		return true
	}
	if del := ac.Delete; del != nil && del.Enabled && usesTracker(del.GroupID) {
		return true
	}
	if cat := ac.Category; cat != nil && cat.Enabled && usesTracker(cat.GroupID) {
		return true
	}
	if move := ac.Move; move != nil && move.Enabled && usesTracker(move.GroupID) {
		return true
	}
	var usage groupingConditionUsage
	for _, cond := range conditionTreesForRule(rule) {
		collectGroupingConditionUsage(cond, &usage)
	}
	return slices.ContainsFunc(usage.groupIDs, usesTracker)
}
