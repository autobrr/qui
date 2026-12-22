// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"maps"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/pkg/releases"
)

type ValueType string

const (
	ValueString  ValueType = "string"
	ValueEnum    ValueType = "enum"
	ValueBoolean ValueType = "boolean"
	ValueInteger ValueType = "integer"
	ValueNumber  ValueType = "number"
)

type Unit string

const (
	UnitNone           Unit = ""
	UnitBytes          Unit = "bytes"
	UnitBytesPerSecond Unit = "bytesPerSecond"
	UnitSeconds        Unit = "seconds"
	UnitFraction       Unit = "fraction"
)

type Requirement struct {
	Key        string
	Label      string
	Capability *qbittorrent.Capability
}

var (
	RequiresLiveReannounce   = Requirement{Key: "supportsLiveReannounce", Label: "qBittorrent 5.0+", Capability: new(qbittorrent.CapLiveReannounce)}
	RequiresListFieldsV5     = Requirement{Key: "supportsListFieldsV5", Label: "qBittorrent 5.0+", Capability: new(qbittorrent.CapListFieldsV5)}
	RequiresTrackerHealth    = Requirement{Key: "supportsTrackerHealth", Label: "qBittorrent 5.1+", Capability: new(qbittorrent.CapTrackerHealth)}
	RequiresListCreatedBy    = Requirement{Key: "supportsListCreatedBy", Label: "qBittorrent 5.2+", Capability: new(qbittorrent.CapListCreatedBy)}
	RequiresLocalAccess      = Requirement{Key: "trustedIdentity", Label: "local filesystem access"}
	RequiresFilesystemAccess = Requirement{Key: "read", Label: "filesystem access"}
)

type noValueTest func(fieldInput, *EvalContext) bool

type fieldInput struct {
	hash           string
	privateUnknown bool
}

func fieldsOf(t *qbt.Torrent) fieldInput {
	return fieldInput{hash: t.Hash, privateUnknown: qbittorrent.PrivateUnknown(t)}
}

type FieldSpec struct {
	Type      ValueType
	Unit      Unit
	Operators []ConditionOperator
	Values    []string
	Requires  Requirement
	Legacy    bool
	Sort      SortValue
	NoValue   noValueTest

	need          func(n *RuleNeeds)
	known         func(ctx *EvalContext, hash string) bool
	confirmed     func(ctx *EvalContext) map[string]struct{}
	crossSeedFact bool
	ruleGroup     bool
}

type SortValue struct {
	Number func(t qbt.Torrent, ctx *EvalContext) float64
	Text   func(t qbt.Torrent) string
}

func (s FieldSpec) Sortable() bool { return s.Sort.Number != nil || s.Sort.Text != nil }

func (s FieldSpec) Scorable() bool { return s.Sort.Number != nil }

func (s FieldSpec) requires(r Requirement) FieldSpec {
	s.Requires = r
	return s
}

func (s FieldSpec) noValue(test noValueTest) FieldSpec {
	s.NoValue = test
	return s
}

func (s FieldSpec) sortNumber(read func(t qbt.Torrent, ctx *EvalContext) float64) FieldSpec {
	s.Sort.Number = read
	return s
}

func (s FieldSpec) sortText(read func(t qbt.Torrent) string) FieldSpec {
	s.Sort.Text = read
	return s
}

func (s FieldSpec) sortAge(stamp func(t qbt.Torrent) int64) FieldSpec {
	return s.sortNumber(func(t qbt.Torrent, ctx *EvalContext) float64 {
		if ts := stamp(t); ts > 0 {
			return float64(getNowUnix(ctx) - ts)
		}
		return 0
	})
}

func (s FieldSpec) needs(need func(n *RuleNeeds)) FieldSpec {
	s.need = need
	return s
}

func (s FieldSpec) knownBy(known func(ctx *EvalContext, hash string) bool) FieldSpec {
	s.known = known
	return s
}

func (s FieldSpec) confirmedBy(confirmed func(ctx *EvalContext) map[string]struct{}) FieldSpec {
	s.confirmed = confirmed
	return s
}

func (s FieldSpec) crossSeedFacts() FieldSpec {
	s.crossSeedFact = true
	return s
}

func (s FieldSpec) groupField() FieldSpec {
	s.ruleGroup = true
	return s
}

func positive(v int64) float64 { return float64(max(v, 0)) }

var ContentLayouts = []string{"Original", "Subfolder", "NoSubfolder"}

var TransferAfters = func() []string {
	values := make([]string, 0, len(transfer.Afters))
	for _, after := range transfer.Afters {
		values = append(values, string(after))
	}
	return values
}()

var TransferWays = []string{"auto", "copy", "bittorrent"}

var TagModes = []string{models.TagModeFull, models.TagModeAdd, models.TagModeRemove}

var DeleteModes = []string{models.DeleteModeKeepFiles, models.DeleteModeWithFiles, models.DeleteModeWithFilesPreserveCrossSeeds, models.DeleteModeWithFilesIncludeCrossSeeds}

var ShareLimitActions = []string{qbt.ShareLimitActionStop, qbt.ShareLimitActionRemove, qbt.ShareLimitActionRemoveWithContent, qbt.ShareLimitActionEnableSuperSeeding}

var ShareLimitsModes = []string{qbt.ShareLimitsModeMatchAny, qbt.ShareLimitsModeMatchAll}

var (
	stringOperators = []ConditionOperator{
		OperatorEqual, OperatorNotEqual, OperatorContains, OperatorNotContains,
		OperatorStartsWith, OperatorEndsWith, OperatorMatches,
	}
	numberOperators = []ConditionOperator{
		OperatorEqual, OperatorNotEqual, OperatorGreaterThan, OperatorGreaterThanOrEqual,
		OperatorLessThan, OperatorLessThanOrEqual, OperatorBetween,
	}
	equalOperators = []ConditionOperator{OperatorEqual, OperatorNotEqual}

	booleanValues = []string{"true", "false"}

	torrentStates = []string{
		"downloading", "uploading", "completed", "stopped", "active", "inactive", "running",
		"stalled", "stalled_uploading", "stalled_downloading", "errored", "tracker_down", "tracker_error",
		"checking", "checkingResumeData", "moving", "missingFiles",
	}
	trackerStatuses    = []string{"not_contacted", "working", "updating", "error", "tracker_error", "unreachable"}
	hardlinkScopes     = []string{HardlinkScopeNone, HardlinkScopeTorrentsOnly, HardlinkScopeInsideQBitTorrent, HardlinkScopeOutsideQBitTorrent, HardlinkScopeBoth}
	seasonPackStatuses = []string{models.SeasonPackStatusPack, models.SeasonPackStatusPacked, models.SeasonPackStatusUnpacked}
	contentTypes       = func() []string {
		values := make([]string, len(releases.ContentTypes))
		for i, contentType := range releases.ContentTypes {
			values[i] = string(contentType)
		}
		return values
	}()
)

func stringField() FieldSpec { return FieldSpec{Type: ValueString, Operators: stringOperators} }
func numberField(t ValueType, unit Unit) FieldSpec {
	return FieldSpec{Type: t, Unit: unit, Operators: numberOperators}
}
func enumField(values []string) FieldSpec {
	return FieldSpec{Type: ValueEnum, Operators: equalOperators, Values: values}
}
func booleanField() FieldSpec {
	return FieldSpec{Type: ValueBoolean, Operators: equalOperators, Values: booleanValues}
}

func RuleBuilderFields() map[ConditionField]FieldSpec {
	fields := maps.Clone(ConditionFields)
	delete(fields, models.FieldInstance)
	return fields
}

var ConditionFields = map[ConditionField]FieldSpec{
	models.FieldInstance: {Type: ValueString, Operators: equalOperators},
	models.FieldName: FieldSpec{
		Type:      ValueString,
		Operators: append(slices.Clone(stringOperators), OperatorExistsIn, OperatorContainsIn),
	}.sortText(func(t qbt.Torrent) string { return strings.ToLower(t.Name) }),
	models.FieldHash:          stringField(),
	models.FieldInfohashV1:    stringField(),
	models.FieldInfohashV2:    stringField(),
	models.FieldMagnetURI:     stringField(),
	models.FieldCategory:      stringField().sortText(func(t qbt.Torrent) string { return strings.ToLower(t.Category) }),
	models.FieldTags:          stringField().sortText(func(t qbt.Torrent) string { return strings.ToLower(t.Tags) }),
	models.FieldSavePath:      stringField().sortText(func(t qbt.Torrent) string { return strings.ToLower(t.SavePath) }),
	models.FieldContentPath:   stringField().sortText(func(t qbt.Torrent) string { return strings.ToLower(t.ContentPath) }),
	models.FieldDownloadPath:  stringField(),
	models.FieldCreatedBy:     stringField().requires(RequiresListCreatedBy),
	models.FieldTrackers:      FieldSpec{Type: ValueString, Operators: stringOperators, Legacy: true}.needs(needTrackerNames),
	models.FieldContentType:   {Type: ValueString, Operators: stringOperators, Values: contentTypes},
	models.FieldEffectiveName: stringField(),

	models.FieldRlsSource:      stringField(),
	models.FieldRlsResolution:  stringField(),
	models.FieldRlsCodec:       stringField(),
	models.FieldRlsHDR:         stringField(),
	models.FieldRlsAudio:       stringField(),
	models.FieldRlsChannels:    stringField(),
	models.FieldRlsGroup:       stringField(),
	models.FieldRlsYear:        numberField(ValueInteger, UnitNone),
	models.FieldState:          enumField(torrentStates).sortText(func(t qbt.Torrent) string { return strings.ToLower(string(t.State)) }),
	models.FieldTracker:        stringField().needs(needTrackerNames).sortText(func(t qbt.Torrent) string { return strings.ToLower(t.Tracker) }),
	models.FieldTrackerStatus:  enumField(trackerStatuses).requires(RequiresTrackerHealth).needs(needTrackerEntries).noValue(trackerDetailsUnavailable),
	models.FieldTrackerMessage: stringField().requires(RequiresTrackerHealth).needs(needTrackerEntries).noValue(trackerDetailsUnavailable),
	models.FieldComment:        stringField().requires(RequiresListFieldsV5).sortText(func(t qbt.Torrent) string { return strings.ToLower(t.Comment) }),

	models.FieldSize:              numberField(ValueInteger, UnitBytes).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.Size) }),
	models.FieldTotalSize:         numberField(ValueInteger, UnitBytes).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.TotalSize) }),
	models.FieldCompleted:         numberField(ValueInteger, UnitBytes),
	models.FieldDownloaded:        numberField(ValueInteger, UnitBytes).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.Downloaded) }),
	models.FieldDownloadedSession: numberField(ValueInteger, UnitBytes),
	models.FieldUploaded:          numberField(ValueInteger, UnitBytes).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.Uploaded) }),
	models.FieldUploadedSession:   numberField(ValueInteger, UnitBytes),
	models.FieldAmountLeft:        numberField(ValueInteger, UnitBytes).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.AmountLeft) }),
	models.FieldFreeSpace: numberField(ValueInteger, UnitBytes).needs(func(n *RuleNeeds) { n.FreeSpace = true }).sortNumber(func(_ qbt.Torrent, ctx *EvalContext) float64 {
		if ctx == nil || ctx.activeFreeSpace == nil {
			return 0
		}
		return positive(ctx.activeFreeSpace.startFreeSpace())
	}),

	models.FieldAddedOn: numberField(ValueInteger, UnitSeconds).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return positive(t.AddedOn) }),
	models.FieldCompletionOn: numberField(ValueInteger, UnitSeconds).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 {
		return float64(qbittorrent.NormalizeCompletionTimestamp(t.CompletionOn))
	}),
	models.FieldLastActivity:             numberField(ValueInteger, UnitSeconds).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return positive(t.LastActivity) }),
	models.FieldSeenComplete:             numberField(ValueInteger, UnitSeconds),
	models.FieldETA:                      numberField(ValueInteger, UnitSeconds),
	models.FieldReannounce:               numberField(ValueInteger, UnitSeconds).requires(RequiresLiveReannounce),
	models.FieldSeedingTime:              numberField(ValueInteger, UnitSeconds).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return positive(t.SeedingTime) }),
	models.FieldTimeActive:               numberField(ValueInteger, UnitSeconds).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return positive(t.TimeActive) }),
	models.FieldMaxSeedingTime:           numberField(ValueInteger, UnitSeconds),
	models.FieldMaxInactiveSeedingTime:   numberField(ValueInteger, UnitSeconds),
	models.FieldSeedingTimeLimit:         numberField(ValueInteger, UnitSeconds),
	models.FieldInactiveSeedingTimeLimit: numberField(ValueInteger, UnitSeconds),

	models.FieldAddedOnAge:      FieldSpec{Type: ValueInteger, Unit: UnitSeconds, Operators: numberOperators, Legacy: true}.sortAge(func(t qbt.Torrent) int64 { return t.AddedOn }),
	models.FieldCompletionOnAge: FieldSpec{Type: ValueInteger, Unit: UnitSeconds, Operators: numberOperators, Legacy: true}.sortAge(func(t qbt.Torrent) int64 { return qbittorrent.NormalizeCompletionTimestamp(t.CompletionOn) }),
	models.FieldLastActivityAge: FieldSpec{Type: ValueInteger, Unit: UnitSeconds, Operators: numberOperators, Legacy: true}.sortAge(func(t qbt.Torrent) int64 { return t.LastActivity }),

	models.FieldRatio:            numberField(ValueNumber, UnitNone).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return t.Ratio }),
	models.FieldRatioLimit:       numberField(ValueNumber, UnitNone),
	models.FieldMaxRatio:         numberField(ValueNumber, UnitNone),
	models.FieldUploadedOverSize: numberField(ValueNumber, UnitNone),
	models.FieldProgress:         numberField(ValueNumber, UnitFraction).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return t.Progress * 100 }),
	models.FieldAvailability:     numberField(ValueNumber, UnitNone).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return t.Availability }),
	models.FieldPopularity:       numberField(ValueNumber, UnitNone).requires(RequiresListFieldsV5),

	models.FieldDlSpeed: numberField(ValueInteger, UnitBytesPerSecond).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.DlSpeed) }),
	models.FieldUpSpeed: numberField(ValueInteger, UnitBytesPerSecond).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.UpSpeed) }),
	models.FieldDlLimit: numberField(ValueInteger, UnitBytesPerSecond),
	models.FieldUpLimit: numberField(ValueInteger, UnitBytesPerSecond),

	models.FieldNumSeeds:      numberField(ValueInteger, UnitNone).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.NumSeeds) }),
	models.FieldNumLeechs:     numberField(ValueInteger, UnitNone).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.NumLeechs) }),
	models.FieldNumComplete:   numberField(ValueInteger, UnitNone).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.NumComplete) }),
	models.FieldNumIncomplete: numberField(ValueInteger, UnitNone).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.NumIncomplete) }),
	models.FieldTrackersCount: numberField(ValueInteger, UnitNone).sortNumber(func(t qbt.Torrent, _ *EvalContext) float64 { return float64(t.TrackersCount) }),
	models.FieldPriority:      numberField(ValueInteger, UnitNone),
	models.FieldGroupSize:     numberField(ValueInteger, UnitNone).groupField(),

	models.FieldPrivate:            booleanField().requires(RequiresListFieldsV5).noValue(func(t fieldInput, _ *EvalContext) bool { return t.privateUnknown }),
	models.FieldAutoManaged:        booleanField(),
	models.FieldFirstLastPiecePrio: booleanField(),
	models.FieldForceStart:         booleanField(),
	models.FieldSequentialDownload: booleanField(),
	models.FieldSuperSeeding:       booleanField(),
	models.FieldIsUnregistered:     booleanField().requires(RequiresTrackerHealth),
	models.FieldHasMissingFiles: booleanField().requires(RequiresFilesystemAccess).needs(func(n *RuleNeeds) { n.MissingFiles = true }).
		knownBy(func(ctx *EvalContext, hash string) bool { _, ok := ctx.HasMissingFilesByHash[hash]; return ok }),
	models.FieldHasSkippedFiles: booleanField().needs(func(n *RuleNeeds) { n.SkippedFiles = true }),
	models.FieldIsGrouped:       booleanField().groupField(),
	models.FieldExistsOnOtherInstance: booleanField().crossSeedFacts().needs(func(n *RuleNeeds) { n.CrossMatch.OtherExists = true }).
		knownBy(otherInstanceCrossSeedKnown).confirmedBy(func(ctx *EvalContext) map[string]struct{} { return ctx.CrossInstanceHashSet }),
	models.FieldSeedingOnOtherInstance: booleanField().crossSeedFacts().needs(func(n *RuleNeeds) { n.CrossMatch.OtherSeeding = true }).
		knownBy(otherInstanceCrossSeedKnown).confirmedBy(func(ctx *EvalContext) map[string]struct{} { return ctx.CrossInstanceSeedingHashSet }),
	models.FieldExistsOnSameInstance: booleanField().crossSeedFacts().needs(func(n *RuleNeeds) { n.CrossMatch.SameExists = true }).
		knownBy(sameInstanceCrossSeedKnown).confirmedBy(func(ctx *EvalContext) map[string]struct{} { return ctx.SameInstanceCrossSeedHashSet }),
	models.FieldSeedingOnSameInstance: booleanField().crossSeedFacts().needs(func(n *RuleNeeds) { n.CrossMatch.SameSeeding = true }).
		knownBy(sameInstanceCrossSeedKnown).confirmedBy(func(ctx *EvalContext) map[string]struct{} { return ctx.SameInstanceCrossSeedSeedingHashSet }),
	models.FieldCrossSeedTags: stringField().crossSeedFacts().needs(func(n *RuleNeeds) { n.CrossMatch.SameTags = true }).knownBy(sameInstanceCrossSeedKnown),

	models.FieldSeasonPackStatus: enumField(seasonPackStatuses).needs(func(n *RuleNeeds) { n.SeasonPack = true }).
		noValue(func(t fieldInput, ctx *EvalContext) bool { return ctx == nil || ctx.seasonPacks.unknown(t.hash) }),
	models.FieldSeasonPackStatusAnyInstance: enumField(seasonPackStatuses).needs(func(n *RuleNeeds) { n.SeasonPackAnyInstance = true }).
		noValue(func(t fieldInput, ctx *EvalContext) bool {
			return ctx == nil || ctx.seasonPacksAnyInstance.unknown(t.hash)
		}),

	models.FieldSystemHour:      numberField(ValueInteger, UnitNone).sortNumber(func(_ qbt.Torrent, ctx *EvalContext) float64 { return float64(evaluateTime(ctx).Hour()) }),
	models.FieldSystemMinute:    numberField(ValueInteger, UnitNone).sortNumber(func(_ qbt.Torrent, ctx *EvalContext) float64 { return float64(evaluateTime(ctx).Minute()) }),
	models.FieldSystemDayOfWeek: numberField(ValueInteger, UnitNone).sortNumber(func(_ qbt.Torrent, ctx *EvalContext) float64 { return float64(evaluateTime(ctx).Weekday()) }),
	models.FieldSystemDay:       numberField(ValueInteger, UnitNone).sortNumber(func(_ qbt.Torrent, ctx *EvalContext) float64 { return float64(evaluateTime(ctx).Day()) }),
	models.FieldSystemMonth:     numberField(ValueInteger, UnitNone).sortNumber(func(_ qbt.Torrent, ctx *EvalContext) float64 { return float64(evaluateTime(ctx).Month()) }),
	models.FieldSystemYear:      numberField(ValueInteger, UnitNone).sortNumber(func(_ qbt.Torrent, ctx *EvalContext) float64 { return float64(evaluateTime(ctx).Year()) }),

	models.FieldHardlinkScope: enumField(hardlinkScopes).requires(RequiresLocalAccess).needs(func(n *RuleNeeds) { n.HardlinkScope = true }).
		knownBy(func(ctx *EvalContext, hash string) bool { _, ok := ctx.HardlinkScopeByHash[hash]; return ok }),
	models.FieldHardlinkScopeCross: enumField(hardlinkScopes).requires(RequiresLocalAccess).needs(func(n *RuleNeeds) { n.HardlinkCrossScope = true }).
		knownBy(func(ctx *EvalContext, hash string) bool { _, ok := ctx.HardlinkCrossScopeByHash[hash]; return ok }),
}

func trackerDetailsUnavailable(t fieldInput, ctx *EvalContext) bool {
	return ctx != nil && ctx.staleTrackerDetails[t.hash]
}

type noValueField struct {
	field   ConditionField
	noValue noValueTest
}

var noValueFields = func() []noValueField {
	var fields []noValueField
	for _, field := range slices.Sorted(maps.Keys(ConditionFields)) {
		if test := ConditionFields[field].NoValue; test != nil {
			fields = append(fields, noValueField{field, test})
		}
	}
	return fields
}()

func fieldHasNoValue(field ConditionField, t *qbt.Torrent, ctx *EvalContext) bool {
	for _, f := range noValueFields {
		if f.field == field {
			return f.noValue(fieldsOf(t), ctx)
		}
	}
	return false
}
