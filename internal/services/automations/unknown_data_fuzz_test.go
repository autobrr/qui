// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
)

const fuzzUnknownHash = "abcdef0123456789abcdef0123456789abcdef01"

var (
	fuzzScopes        = []string{HardlinkScopeNone, HardlinkScopeTorrentsOnly, HardlinkScopeOutsideQBitTorrent, HardlinkScopeBoth}
	fuzzScopeOperands = []string{HardlinkScopeNone, HardlinkScopeTorrentsOnly, HardlinkScopeOutsideQBitTorrent, HardlinkScopeInsideQBitTorrent}
)

func fuzzFilesystemLeaf(b byte) *models.RuleCondition {
	operator := models.OperatorEqual
	if b&0x10 != 0 {
		operator = models.OperatorNotEqual
	}
	leaf := &models.RuleCondition{Operator: operator, Negate: b&0x20 != 0}
	switch b & 7 {
	case 0, 1:
		leaf.Field, leaf.Value = FieldHardlinkScope, fuzzScopeOperands[int(b>>6)]
	case 2, 3:
		leaf.Field, leaf.Value = FieldHardlinkScopeCross, fuzzScopeOperands[int(b>>6)]
	case 4, 5:
		leaf.Field, leaf.Value = FieldHasMissingFiles, "true"
		if b&0x40 != 0 {
			leaf.Value = "false"
		}
	case 6:
		leaf.Field, leaf.Operator, leaf.Value = FieldName, models.OperatorContains, "Example"
	default:
		leaf.Field, leaf.Operator, leaf.Value = FieldName, models.OperatorContains, "Absent"
	}
	return leaf
}

func fuzzFilesystemTree(data []byte, at *int, depth int) *models.RuleCondition {
	b := byte(0)
	if *at < len(data) {
		b = data[*at]
	}
	*at++
	if depth >= 4 || b&3 != 3 || *at >= len(data) {
		return fuzzFilesystemLeaf(b >> 2)
	}
	group := &models.RuleCondition{Operator: models.OperatorAnd, Negate: b&8 != 0}
	if b&4 != 0 {
		group.Operator = models.OperatorOr
	}
	for range int(b>>4&3) + 1 {
		group.Conditions = append(group.Conditions, fuzzFilesystemTree(data, at, depth+1))
	}
	return group
}

type fuzzFilesystemFacts struct {
	trusted, canRead  bool
	scope, crossScope *string
	missing           *bool
}

func (facts fuzzFilesystemFacts) context() *EvalContext {
	ctx := &EvalContext{
		InstanceHasTrustedIdentity: facts.trusted,
		InstanceCanRead:            facts.canRead,
		HardlinkScopeByHash:        map[string]string{},
		HardlinkCrossScopeByHash:   map[string]string{},
		HasMissingFilesByHash:      map[string]bool{},
	}
	if facts.scope != nil {
		ctx.HardlinkScopeByHash[fuzzUnknownHash] = *facts.scope
	}
	if facts.crossScope != nil {
		ctx.HardlinkCrossScopeByHash[fuzzUnknownHash] = *facts.crossScope
	}
	if facts.missing != nil {
		ctx.HasMissingFilesByHash[fuzzUnknownHash] = *facts.missing
	}
	return ctx
}

func (facts fuzzFilesystemFacts) fills() []fuzzFilesystemFacts {
	scopeChoices := func(known bool, value *string) []*string {
		if known && value != nil {
			return []*string{value}
		}
		var out []*string
		for _, scope := range fuzzScopes {
			out = append(out, new(scope))
		}
		return out
	}
	missingChoices := []*bool{facts.missing}
	if !facts.canRead || facts.missing == nil {
		missingChoices = []*bool{new(true), new(false)}
	}
	scopes, crossScopes := scopeChoices(facts.trusted, facts.scope), scopeChoices(facts.trusted, facts.crossScope)
	out := make([]fuzzFilesystemFacts, 0, len(scopes)*len(crossScopes)*len(missingChoices))
	for _, scope := range scopes {
		for _, crossScope := range crossScopes {
			for _, missing := range missingChoices {
				out = append(out, fuzzFilesystemFacts{trusted: true, canRead: true, scope: scope, crossScope: crossScope, missing: missing})
			}
		}
	}
	return out
}

func FuzzUnknownFilesystemDataNeverMakesAMatch(f *testing.F) {
	f.Add([]byte{0x20 << 2}, uint16(0x00))
	f.Add([]byte{0x22 << 2}, uint16(0x03))
	f.Add([]byte{0x34 << 2}, uint16(0x00))
	f.Add([]byte{0x0b, 0x00, 0x18}, uint16(0x00))
	f.Add([]byte{0x0f, 0x00, 0x04, 0x18}, uint16(0x03))
	f.Add([]byte{0x1f, 0x00, 0x18, 0x10}, uint16(0x1f))
	f.Add([]byte{0x00}, uint16(0x1f))
	f.Fuzz(func(t *testing.T, shape []byte, knowledge uint16) {
		at := 0
		tree := fuzzFilesystemTree(shape, &at, 0)
		scope, crossScope, missing := fuzzScopes[knowledge>>5&3], fuzzScopes[knowledge>>7&3], knowledge&0x200 != 0
		facts := fuzzFilesystemFacts{trusted: knowledge&1 != 0, canRead: knowledge&2 != 0}
		if knowledge&4 != 0 {
			facts.scope = new(scope)
		}
		if knowledge&8 != 0 {
			facts.crossScope = new(crossScope)
		}
		if knowledge&0x10 != 0 {
			facts.missing = new(missing)
		}
		torrent := qbt.Torrent{Hash: fuzzUnknownHash, Name: "Example.Show.S01E01.1080p.WEB-DL-GRP"}
		if !EvaluateConditionWithContext(tree, torrent, facts.context(), 0) {
			return
		}
		for _, fill := range facts.fills() {
			if !EvaluateConditionWithContext(tree, torrent, fill.context(), 0) {
				t.Fatalf("the condition matches with unknown filesystem data (%+v) but not once it is known (scope %q, cross scope %q, missing files %t)",
					facts, *fill.scope, *fill.crossScope, *fill.missing)
			}
		}
	})
}
