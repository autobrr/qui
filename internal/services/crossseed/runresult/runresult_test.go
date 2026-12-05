// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runresult

import (
	"encoding/json/v2"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestEachReasonReadsBackFromItsCodeAndItsStatus(t *testing.T) {
	t.Parallel()

	classes := []Class{ClassAdded, ClassExists, ClassSkipped, ClassStranded, ClassFailed}
	require.NotEmpty(t, known)
	for name, reason := range known {
		require.Contains(t, []string{reason.Code(), reason.String()}, name)
		require.Equal(t, reason, Parse(reason.Code()))
		require.Equal(t, reason, Parse(reason.String()))
		require.Contains(t, classes, reason.Class())

		encoded, err := json.Marshal(struct{ Status Reason }{reason})
		require.NoError(t, err)
		require.JSONEq(t, `{"Status":"`+reason.String()+`"}`, string(encoded))
		var decoded struct{ Status Reason }
		require.NoError(t, json.Unmarshal(encoded, &decoded))
		require.Equal(t, reason, decoded.Status)
	}
}

func TestAnUnknownCodeIsAFailedReasonThatKeepsTheCode(t *testing.T) {
	t.Parallel()

	reason := Parse("a_status_from_a_newer_qui")
	require.Equal(t, ClassFailed, reason.Class())
	require.Equal(t, "unknown", reason.Code())
	require.Equal(t, "a_status_from_a_newer_qui", reason.String())

	encoded, err := json.Marshal(struct{ Status Reason }{reason})
	require.NoError(t, err)
	require.JSONEq(t, `{"Status":"a_status_from_a_newer_qui"}`, string(encoded))
}

func TestRSSReasonsKeepTheStatusThatQuiStoredBefore(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		reason       Reason
		code, stored string
	}{
		{SeasonPackCooldown, "season_pack_cooldown", "skipped"},
		{WouldAdd, "would_add", "dry-run"},
		{NoInstance, "no_instance", "no_result"},
	} {
		require.Equal(t, tt.code, tt.reason.Code())
		require.Equal(t, tt.stored, tt.reason.String())
		require.Equal(t, ClassSkipped, tt.reason.Class())
	}
}

func TestTheWebHasAPhraseForEachReason(t *testing.T) {
	t.Parallel()

	source, err := os.ReadFile("../../../../web/src/components/cross-seed/run-result.ts")
	require.NoError(t, err)
	_, keys, found := strings.Cut(string(source), "const reasonKeys = {")
	require.True(t, found, "run-result.ts has no reasonKeys")
	keys, _, _ = strings.Cut(keys, "\n}")

	matches := regexp.MustCompile(`(?m)^\s+(\w+): "crossseed:runResult\.reasons\.`).FindAllStringSubmatch(keys, -1)
	web := make([]string, 0, len(matches))
	for _, match := range matches {
		web = append(web, match[1])
	}
	var codes []string
	for _, reason := range known {
		if !slices.Contains(codes, reason.Code()) {
			codes = append(codes, reason.Code())
		}
	}
	require.ElementsMatch(t, codes, web)
}
