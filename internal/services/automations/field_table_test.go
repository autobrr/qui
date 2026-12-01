// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"go/ast"
	"go/parser"
	"go/token"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestConditionFieldsHasEveryField(t *testing.T) {
	file, err := parser.ParseFile(token.NewFileSet(), "../../models/automation.go", nil, 0)
	require.NoError(t, err)

	var fields []ConditionField
	for _, decl := range file.Decls {
		gen, ok := decl.(*ast.GenDecl)
		if !ok || gen.Tok != token.CONST {
			continue
		}
		for _, spec := range gen.Specs {
			value := spec.(*ast.ValueSpec)
			if ident, ok := value.Type.(*ast.Ident); !ok || ident.Name != "ConditionField" {
				continue
			}
			for _, v := range value.Values {
				name, err := strconv.Unquote(v.(*ast.BasicLit).Value)
				require.NoError(t, err)
				fields = append(fields, ConditionField(name))
			}
		}
	}

	require.NotEmpty(t, fields)
	for _, field := range fields {
		_, ok := ConditionFields[field]
		require.True(t, ok, "%s has no entry in ConditionFields", field)
	}
	require.Len(t, ConditionFields, len(fields), "ConditionFields has an entry for a field that is not a ConditionField constant")
}

func TestConditionFieldsThatReadFilesDeclareNeedsAndKnown(t *testing.T) {
	var checked int
	for field, spec := range ConditionFields {
		if spec.Requires != RequiresLocalAccess && spec.Requires != RequiresFilesystemAccess {
			continue
		}
		checked++
		require.NotNil(t, spec.need, "%s reads files but declares no pre-fetch need", field)
		require.NotNil(t, spec.known, "%s reads files but declares no known-ness", field)
	}
	require.NotZero(t, checked)
}

func TestConditionFieldsThatNeedCrossSeedFactsAreCrossSeedFactFields(t *testing.T) {
	var checked int
	for field, spec := range ConditionFields {
		if spec.need == nil {
			continue
		}
		var needs RuleNeeds
		spec.need(&needs)
		if needs.CrossMatch == (CrossMatchNeeds{}) {
			continue
		}
		checked++
		require.True(t, spec.crossSeedFact, "%s needs cross-seed facts but is not marked as a cross-seed fact field", field)
		require.NotNil(t, spec.known, "%s needs cross-seed facts but declares no known-ness", field)
	}
	require.NotZero(t, checked)
}

func TestConditionFieldsWithConfirmedHashesAreKnownCrossSeedFactFields(t *testing.T) {
	var checked int
	for field, spec := range ConditionFields {
		if spec.confirmed == nil {
			continue
		}
		checked++
		require.NotNil(t, spec.known, "%s has confirmed hashes but declares no known-ness", field)
		require.True(t, spec.crossSeedFact, "%s has confirmed hashes but is not marked as a cross-seed fact field", field)
	}
	require.NotZero(t, checked)
}
