// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

type previewActionCase struct {
	Name       string          `json:"name"`
	Conditions json.RawMessage `json:"conditions"`
	Expected   string          `json:"expected"`
}

var conditionFieldsThatAreNoAction = []string{"schemaVersion", "grouping"}

var previewActionNames = map[string]previewActionType{
	"none":              previewActionNone,
	"delete":            previewActionDelete,
	"category":          previewActionCategory,
	"tag":               previewActionTag,
	"deleteAndCategory": previewActionDeleteAndCategory,
}

func readPreviewActionCases(t *testing.T) []previewActionCase {
	t.Helper()
	data, err := os.ReadFile("testdata/preview_actions.json")
	require.NoError(t, err)
	var cases []previewActionCase
	require.NoError(t, json.Unmarshal(data, &cases))
	require.NotEmpty(t, cases)
	return cases
}

func TestDetectPreviewAction(t *testing.T) {
	for _, tt := range readPreviewActionCases(t) {
		t.Run(tt.Name, func(t *testing.T) {
			want, ok := previewActionNames[tt.Expected]
			require.True(t, ok, "unknown expected preview action %q", tt.Expected)
			var conditions models.ActionConditions
			require.NoError(t, json.Unmarshal(tt.Conditions, &conditions))
			require.Equal(t, want, detectPreviewAction(&conditions))
		})
	}
}

func TestPreviewActionCasesCoverEachActionAndEachPreviewAction(t *testing.T) {
	cases := readPreviewActionCases(t)

	alone := make(map[string]bool)
	expected := make(map[string]bool)
	for _, tt := range cases {
		expected[tt.Expected] = true
		var fields map[string]json.RawMessage
		require.NoError(t, json.Unmarshal(tt.Conditions, &fields), tt.Name)
		for _, name := range conditionFieldsThatAreNoAction {
			delete(fields, name)
		}
		if len(fields) == 1 {
			for field := range fields {
				alone[field] = true
			}
		}
	}

	conditionsType := reflect.TypeFor[models.ActionConditions]()
	for field := range conditionsType.Fields() {
		name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if slices.Contains(conditionFieldsThatAreNoAction, name) {
			continue
		}
		require.True(t, alone[name], "testdata/preview_actions.json needs a row that holds %q alone", name)
	}
	for name := range previewActionNames {
		require.True(t, expected[name], "testdata/preview_actions.json needs a row that expects %q", name)
	}
}
