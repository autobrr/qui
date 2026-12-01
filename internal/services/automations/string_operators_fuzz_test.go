// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
)

func FuzzNegatedStringOperatorsNegateTheirPositive(f *testing.F) {
	for _, seed := range []struct {
		value, pattern string
		regex          bool
	}{
		{"Example.Show.S01E01.1080p.WEB-DL-GRP", `(?i)1080p`, true},
		{"Example.Show.S01E01.1080p.WEB-DL-GRP", `2160p`, true},
		{"tracker.example,other.example", `^tracker\.`, true},
		{"keep, seen", "seen", true},
		{"", ".*", true},
		{"keep, seen", "SEEN", false},
		{"", "", false},
	} {
		f.Add(seed.value, seed.pattern, seed.regex)
	}
	f.Fuzz(func(t *testing.T, value, pattern string, regex bool) {
		if !utf8.ValidString(value) || !utf8.ValidString(pattern) {
			t.Skip()
		}
		candidates := strings.Split(value, ",")
		for _, pair := range [][2]models.ConditionOperator{
			{models.OperatorContains, models.OperatorNotContains},
			{models.OperatorEqual, models.OperatorNotEqual},
		} {
			positive := &models.RuleCondition{Operator: pair[0], Value: pattern, Regex: regex}
			negative := &models.RuleCondition{Operator: pair[1], Value: pattern, Regex: regex}
			if positive.CompileRegex() != nil || negative.CompileRegex() != nil {
				t.Skip()
			}
			for _, compare := range []struct {
				name string
				run  func(cond *models.RuleCondition) bool
			}{
				{"compareString", func(cond *models.RuleCondition) bool { return compareString(value, cond) }},
				{"compareStringCandidates", func(cond *models.RuleCondition) bool { return compareStringCandidates(candidates, cond) }},
				{"compareTags", func(cond *models.RuleCondition) bool { return compareTags(value, cond) }},
			} {
				if compare.run(positive) == compare.run(negative) {
					t.Fatalf("%s of %q against %q (regex %t): %s and %s both give %t", compare.name, value, pattern, regex, pair[0], pair[1], compare.run(positive))
				}
			}
		}
	})
}

func fuzzTagSet(raw string) []string {
	var tags []string
	for part := range strings.SplitSeq(raw, ",") {
		if tag := strings.TrimSpace(part); tag != "" && !slices.Contains(tags, tag) {
			tags = append(tags, tag)
		}
	}
	return tags
}

func FuzzTagConditionsReadTheTagsAsASet(f *testing.F) {
	f.Add("movies,keep,seen", "seen", uint8(0), uint8(1))
	f.Add("keep,seen", "keep, seen", uint8(1), uint8(2))
	f.Add("4k,hdr", "4k", uint8(2), uint8(3))
	f.Add("cross-seed,racing", "seed", uint8(3), uint8(4))
	f.Add("cross-seed,racing", "racing", uint8(4), uint8(5))
	f.Add("cross-seed,racing", "cross", uint8(5), uint8(6))
	f.Add("a", "", uint8(0), uint8(0))
	f.Fuzz(func(t *testing.T, raw, value string, operatorIndex, order uint8) {
		if !utf8.ValidString(raw) || !utf8.ValidString(value) {
			t.Skip()
		}
		tags := fuzzTagSet(raw)
		if len(tags) == 0 {
			t.Skip()
		}
		operators := []models.ConditionOperator{
			models.OperatorEqual, models.OperatorNotEqual, models.OperatorContains,
			models.OperatorNotContains, models.OperatorStartsWith, models.OperatorEndsWith,
		}
		operator := operators[int(operatorIndex)%len(operators)]
		matches := func(tagsRaw, value string, operator models.ConditionOperator) bool {
			return EvaluateConditionWithContext(&models.RuleCondition{Field: FieldTags, Operator: operator, Value: value}, qbt.Torrent{Tags: tagsRaw}, nil, 0)
		}

		plain := strings.Join(tags, ",")
		want := matches(plain, value, operator)
		reordered := slices.Clone(tags)
		shift := int(order) % len(reordered)
		reordered = append(reordered[shift:], reordered[:shift]...)
		if order&0x80 != 0 {
			slices.Reverse(reordered)
		}
		spaced := strings.Join(reordered, " , ") + ", "
		if got := matches(spaced, value, operator); got != want {
			t.Fatalf("%s %q gives %t on tags %q and %t on the same tags as %q", operator, value, want, plain, got, spaced)
		}
		for _, tag := range tags {
			if !matches(spaced, tag, models.OperatorEqual) {
				t.Fatalf("tags %q hold %q, yet EQUAL %q does not match", spaced, tag, tag)
			}
		}
	})
}
