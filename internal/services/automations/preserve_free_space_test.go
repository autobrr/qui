// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"maps"
	"slices"
	"strconv"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func TestDeletionSelection_FreeSpacePreserveCountsAGroupThatTheRunRemovesWhole(t *testing.T) {
	const (
		shared = int64(30_000_000_000)
		extra  = int64(5)
		small  = int64(2)
		alone  = int64(20_000_000_000)
		start  = int64(10_000_000_000)
	)
	tagged := func(id int, tag string, belowBytes int64) *models.Automation {
		cond := &models.RuleCondition{Field: FieldTags, Operator: models.OperatorContains, Value: tag}
		if belowBytes > 0 {
			cond = &models.RuleCondition{Operator: models.OperatorAnd, Conditions: []*models.RuleCondition{
				{Field: models.FieldFreeSpace, Operator: models.OperatorLessThan, Value: strconv.FormatInt(belowBytes, 10)},
				cond,
			}}
		}
		return &models.Automation{ID: id, Enabled: true, TrackerPattern: "*", Conditions: &models.ActionConditions{
			SchemaVersion: "1",
			Delete:        &models.DeleteAction{Enabled: true, Mode: models.DeleteModeWithFilesPreserveCrossSeeds, Condition: cond},
		}}
	}

	tests := []struct {
		name       string
		tags       [4]string
		rules      []*models.Automation
		otherKeeps string
		wantClaims []string
		wantFreed  int64
		wantKept   map[string]bool
	}{
		{
			name:       "the rule removes the group whole and counts its files one time",
			tags:       [4]string{"del", "del", "del", "del"},
			rules:      []*models.Automation{tagged(1, "del", 100_000_000_000)},
			wantClaims: []string{groupHashA, groupHashB, groupHashC, groupHashD},
			wantFreed:  shared + extra + alone,
			wantKept:   map[string]bool{groupHashA: false, groupHashB: false, groupHashC: false, groupHashD: false},
		},
		{
			name:       "the rule stops when the group brings it to its target",
			tags:       [4]string{"del", "del", "del", "del"},
			rules:      []*models.Automation{tagged(1, "del", 35_000_000_000)},
			wantClaims: []string{groupHashA, groupHashB, groupHashC},
			wantFreed:  shared + extra,
			wantKept:   map[string]bool{groupHashA: false, groupHashB: false, groupHashC: false},
		},
		{
			name:       "a torrent of the group stays and the rule counts nothing for it",
			tags:       [4]string{"del", "del", "", "del"},
			rules:      []*models.Automation{tagged(1, "del", 100_000_000_000)},
			wantClaims: []string{groupHashA, groupHashB, groupHashD},
			wantFreed:  alone,
			wantKept:   map[string]bool{groupHashA: true, groupHashB: true, groupHashD: false},
		},
		{
			name:       "the rule whose claim completes the group counts its files",
			tags:       [4]string{"first", "first", "del", "del"},
			rules:      []*models.Automation{tagged(1, "first", 0), tagged(2, "del", 100_000_000_000)},
			wantClaims: []string{groupHashA, groupHashB, groupHashC, groupHashD},
			wantFreed:  shared + extra + alone,
			wantKept:   map[string]bool{groupHashA: false, groupHashB: false, groupHashC: false, groupHashD: false},
		},
		{
			name:       "a torrent on another instance shares the files and the rule counts nothing for the group",
			tags:       [4]string{"del", "del", "del", "del"},
			rules:      []*models.Automation{tagged(1, "del", 100_000_000_000)},
			otherKeeps: groupHashB,
			wantClaims: []string{groupHashA, groupHashB, groupHashC, groupHashD},
			wantFreed:  alone,
			wantKept:   map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true, groupHashD: false},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			torrents := []qbt.Torrent{
				{Hash: groupHashA, Tags: tt.tags[0], Size: shared + extra, AddedOn: 1000, SavePath: "/data", ContentPath: "/data/movie"},
				{Hash: groupHashB, Tags: tt.tags[1], Size: shared + small, AddedOn: 2000, SavePath: "/data", ContentPath: "/data/movie"},
				{Hash: groupHashC, Tags: tt.tags[2], Size: shared, AddedOn: 3000, SavePath: "/data/movie", ContentPath: "/data/movie"},
				{Hash: groupHashD, Tags: tt.tags[3], Size: alone, AddedOn: 4000, SavePath: "/data", ContentPath: "/data/other"},
			}
			file := qbt.TorrentFile{Name: "movie/main.mkv", Size: shared, Priority: 1}
			evalCtx := &EvalContext{
				freeSpaceLedgers: testFreeSpaceLedgers(start, tt.rules...),
				CrossSeedFilesByHash: map[string]qbt.TorrentFiles{
					groupHashA: {file, {Name: "movie/main.nfo", Size: extra, Priority: 1}},
					groupHashB: {file, {Name: "movie/other.nfo", Size: small, Priority: 1}},
					groupHashC: {{Name: "main.mkv", Size: shared, Priority: 1}},
				},
				SameInstanceContentByHash: sharingByContentPath(torrents),
			}
			if tt.otherKeeps != "" {
				evalCtx.CrossInstanceSharedHashSet = map[string]struct{}{tt.otherKeeps: {}}
			}

			selection := selectTestDeletions(t, tt.rules, torrents, evalCtx)

			require.Equal(t, tt.wantClaims, slices.Sorted(maps.Keys(selection.triggers)))
			ledger := evalCtx.freeSpaceLedgers[tt.rules[len(tt.rules)-1].ID]
			require.Equal(t, tt.wantFreed, ledger.projectedFreedBytes())
			kept := make(map[string]bool)
			for hash, selected := range selection.byHash {
				kept[hash] = selected.filesKept()
			}
			require.Equal(t, tt.wantKept, kept)
		})
	}
}

func TestPreserveLastTorrentCoversSharedFilesInSelectionOrder(t *testing.T) {
	rule := freeSpaceRule(DeleteModeWithFilesPreserveCrossSeeds, "500000000")
	torrents := []qbt.Torrent{
		{Hash: groupHashA, Name: "1", SavePath: "/d", ContentPath: "/d/f"},
		{Hash: groupHashB, Name: "3", SavePath: "/d", ContentPath: "/d/f"},
		{Hash: groupHashC, Name: "2", SavePath: "/d", ContentPath: "/d/f"},
		{Hash: groupHashD, Name: "4", Size: 450000000, SavePath: "/d", ContentPath: "/d/g"},
	}
	movie := qbt.TorrentFile{Name: "f/movie", Size: 100000000, Priority: 1, Progress: 1}
	skipped := qbt.TorrentFile{Name: "f/skipped", Size: 500000000}
	extra := qbt.TorrentFile{Name: "f/subs", Size: 5, Priority: 1, Progress: 1}
	other := qbt.TorrentFile{Name: "f/other", Size: 5, Priority: 1, Progress: 1}
	for _, tt := range []struct {
		name                 string
		first, second, third qbt.TorrentFiles
		last                 string
	}{
		{"a skipped file adds no bytes", qbt.TorrentFiles{movie, skipped}, qbt.TorrentFiles{movie, extra, {Name: "f/ignored", Size: 50}}, qbt.TorrentFiles{movie}, groupHashC},
		{"the first of two equal packs wins", qbt.TorrentFiles{movie}, qbt.TorrentFiles{movie, extra}, qbt.TorrentFiles{movie, other}, groupHashC},
		{"the last torrent must cover the shared extra", qbt.TorrentFiles{movie, extra}, qbt.TorrentFiles{movie, {Name: "f/unique", Size: 10, Priority: 1}}, qbt.TorrentFiles{movie, extra}, groupHashA},
	} {
		t.Run(tt.name, func(t *testing.T) {
			ev := &EvalContext{
				freeSpaceLedgers:          testFreeSpaceLedgers(0, rule),
				SameInstanceContentByHash: sharingByContentPath(torrents),
				CrossSeedFilesByHash: map[string]qbt.TorrentFiles{
					groupHashA: tt.first, groupHashC: tt.second, groupHashB: tt.third,
				},
			}
			sel := selectTestDeletions(t, []*models.Automation{rule}, torrents, ev)
			require.Equal(t, []string{groupHashA, groupHashC, groupHashB, groupHashD}, sel.order)
			require.Equal(t, int64(550000005), ev.freeSpaceLedgers[1].projectedFreedBytes())
			require.True(t, sel.byHash[tt.last].isLastOfGroup())
		})
	}
}

func TestApplyRules_OnlyTheRuleThatCountsTheGroupStartsTheCooldown(t *testing.T) {
	freeSpace := preserveRule(1, "low")
	freeSpace.Conditions.Delete.Condition = &models.RuleCondition{Operator: models.OperatorAnd, Conditions: []*models.RuleCondition{
		{Field: FieldFreeSpace, Operator: models.OperatorLessThan, Value: "1500"},
		tagsContain("low"),
	}}

	tests := map[string]struct {
		tagOfLast    string
		wantFiles    []string
		wantCooldown bool
	}{
		"another rule removes the last torrent with the files": {"del", []string{groupHashC}, false},
		"free space counts the group":                          {"low", []string{groupHashC}, true},
		"the last torrent stays and the files stay":            {"", nil, false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			svc, instanceID, stub := newWriteStubService(t, []stubTorrent{
				{groupHashA, groupName, "low", ""},
				{groupHashB, groupName, "low", ""},
				{groupHashC, groupName, tt.tagOfLast, ""},
			})
			stub.setFiles(groupHashC, groupFile, groupExtraFile)

			_, err := svc.applyRulesForInstance(t.Context(), instanceID, true, []*models.Automation{freeSpace, preserveRule(2, "del")}, false)
			require.NoError(t, err)

			require.Equal(t, tt.wantFiles, stub.filesDeleted())
			_, cooling := svc.lastFreeSpaceDeleteAt[instanceID]
			require.Equal(t, tt.wantCooldown, cooling)
		})
	}
}

func TestApplyRules_SkippedFilesDoNotStartTheFreeSpaceCooldown(t *testing.T) {
	svc, instanceID, stub := newWriteStubService(t, []stubTorrent{
		{groupHashA, groupName, "low", ""},
		{groupHashB, groupName, "low", ""},
	})
	skipped := strings.Replace(groupFile, `"priority":1`, `"priority":0`, 1)
	stub.setFiles(groupHashA, skipped)
	stub.setFiles(groupHashB, skipped)
	rule := freeSpaceRule(DeleteModeWithFilesPreserveCrossSeeds, "1500")

	_, err := svc.applyRulesForInstance(t.Context(), instanceID, true, []*models.Automation{rule}, false)
	require.NoError(t, err)
	require.Len(t, stub.filesDeleted(), 1)
	require.NotContains(t, svc.lastFreeSpaceDeleteAt, instanceID)
}
