// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"encoding/json"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	groupHashA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	groupHashB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	groupHashC = "cccccccccccccccccccccccccccccccccccccccc"
	groupHashD = "dddddddddddddddddddddddddddddddddddddddd"

	groupName = "Quiet.Coast.2020.1080p.BluRay.x264-GRP"
	otherName = "Silent.Shore.2021.1080p.BluRay.x264-GRP"

	groupFile      = `{"index":0,"name":"Quiet.Coast.2020.1080p.BluRay.x264-GRP.mkv","size":1000,"progress":1,"priority":1}`
	groupExtraFile = `{"index":1,"name":"Quiet.Coast.2020.1080p.BluRay.x264-GRP.nfo","size":10,"progress":1,"priority":1}`
)

type deleteRequest struct {
	hashes    []string
	withFiles bool
}

func (s *stubQbt) deleteRequests() []deleteRequest {
	var out []deleteRequest
	for _, write := range s.recordedWrites() {
		if write.path == "torrents/delete" {
			out = append(out, deleteRequest{
				hashes:    strings.Split(write.form.Get("hashes"), "|"),
				withFiles: write.form.Get("deleteFiles") == "true",
			})
		}
	}
	return out
}

func (s *stubQbt) setFiles(hash string, files ...string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.files[hash] = "[" + strings.Join(files, ",") + "]"
}

func refuseDeleteOf(hash string) func(string, url.Values) bool {
	return func(path string, form url.Values) bool {
		return path == "torrents/delete" && strings.Contains(form.Get("hashes"), hash)
	}
}

func preserveRule(id int, tag string) *models.Automation {
	return namedDeleteRule(id, "preserve "+tag, DeleteModeWithFilesPreserveCrossSeeds, tag)
}

func deleteFilesKept(t *testing.T, svc *Service, instanceID int) map[string]bool {
	t.Helper()
	activities, err := svc.activityStore.ListByInstance(t.Context(), instanceID, 100)
	require.NoError(t, err)
	kept := make(map[string]bool)
	for _, activity := range activities {
		if activity.Action != models.ActivityActionDeletedCondition {
			continue
		}
		var details struct {
			FilesKept bool `json:"filesKept"`
		}
		require.NoError(t, json.Unmarshal(activity.Details, &details))
		kept[activity.Hash] = details.FilesKept
	}
	return kept
}

func TestApplyRules_PreserveRemovesTheFilesOfAGroupThatTheRunRemovesWhole(t *testing.T) {
	group := func(tagA, tagB, tagC string) []stubTorrent {
		return []stubTorrent{
			{groupHashA, groupName, tagA, ""},
			{groupHashB, groupName, tagB, ""},
			{groupHashC, groupName, tagC, ""},
			{groupHashD, otherName, "", ""},
		}
	}
	one := []*models.Automation{preserveRule(1, "del")}
	all := []string{groupHashA, groupHashB, groupHashC}

	tests := []struct {
		name      string
		torrents  []stubTorrent
		rules     []*models.Automation
		setup     func(t *testing.T, svc *Service, stub *stubQbt)
		wantGone  []string
		wantFiles []string
		wantKept  map[string]bool
	}{
		{
			name:      "one rule removes every torrent of the group",
			torrents:  group("del", "del", "del"),
			rules:     one,
			wantGone:  all,
			wantFiles: []string{groupHashC},
			wantKept:  map[string]bool{groupHashA: false, groupHashB: false, groupHashC: false},
		},
		{
			name:     "one torrent of the group does not match",
			torrents: group("del", "", "del"),
			rules:    one,
			wantGone: []string{groupHashA, groupHashC},
			wantKept: map[string]bool{groupHashA: true, groupHashC: true},
		},
		{
			name:      "two rules remove the group together",
			torrents:  group("del", "other", "del"),
			rules:     []*models.Automation{preserveRule(1, "del"), preserveRule(2, "other")},
			wantGone:  all,
			wantFiles: []string{groupHashC},
			wantKept:  map[string]bool{groupHashA: false, groupHashB: false, groupHashC: false},
		},
		{
			name:     "each torrent goes in a request of its own",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, svc *Service, _ *stubQbt) {
				svc.cfg.MaxBatchHashes = 1
			},
			wantGone:  all,
			wantFiles: []string{groupHashC},
			wantKept:  map[string]bool{groupHashA: false, groupHashB: false, groupHashC: false},
		},
		{
			name:     "qBittorrent refuses to remove one of the first torrents",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, svc *Service, stub *stubQbt) {
				svc.cfg.MaxBatchHashes = 1
				stub.refuse = refuseDeleteOf(groupHashA)
			},
			wantGone: []string{groupHashB, groupHashC},
			wantKept: map[string]bool{groupHashB: true, groupHashC: true},
		},
		{
			name:     "qBittorrent refuses to remove the last torrent",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.refuse = refuseDeleteOf(groupHashC)
			},
			wantGone: []string{groupHashA, groupHashB},
			wantKept: map[string]bool{groupHashA: true, groupHashB: true},
		},
		{
			name:     "a Hold keeps one of the first torrents",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(t *testing.T, svc *Service, _ *stubQbt) {
				held, err := infohash.Parse(groupHashB)
				require.NoError(t, err)
				svc.syncManager.SetHolds(gateHolds{held: held})
			},
			wantGone: []string{groupHashA, groupHashC},
			wantKept: map[string]bool{groupHashA: true, groupHashC: true},
		},
		{
			name:     "a torrent on another instance shares the files of one torrent",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, svc *Service, _ *stubQbt) {
				matcher := svc.crossMatcher.(sharedFilesMatcher)
				matcher.otherShared = map[string]struct{}{groupHashB: {}}
				svc.crossMatcher = matcher
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name: "a season pack and its episodes",
			torrents: []stubTorrent{
				{groupHashA, "Example.Show.S01E01.1080p.WEB-DL-GRP", "del", ""},
				{groupHashB, "Example.Show.S01.1080p.WEB-DL-GRP", "del", ""},
				{groupHashC, "Example.Show.S01E02.1080p.WEB-DL-GRP", "del", ""},
			},
			rules: one,
			setup: func(_ *testing.T, svc *Service, stub *stubQbt) {
				first := `{"index":0,"name":"Example.Show.S01/E01.mkv","size":1000,"progress":1,"priority":1}`
				second := `{"index":1,"name":"Example.Show.S01/E02.mkv","size":1000,"progress":1,"priority":1}`
				stub.setFiles(groupHashA, first)
				stub.setFiles(groupHashB, first, second)
				stub.setFiles(groupHashC, second)
				matcher := svc.crossMatcher.(sharedFilesMatcher)
				matcher.sharing = map[string][]string{groupHashA: {groupHashB}, groupHashB: {groupHashA, groupHashC}, groupHashC: {groupHashB}}
				svc.crossMatcher = matcher
			},
			wantGone:  all,
			wantFiles: []string{groupHashB},
			wantKept:  map[string]bool{groupHashA: false, groupHashB: false, groupHashC: false},
		},
		{
			name:     "a keep-files rule removes one torrent of the group",
			torrents: group("keep", "del", "del"),
			rules: []*models.Automation{
				namedDeleteRule(1, "keep files", DeleteModeKeepFiles, "keep"),
				preserveRule(2, "del"),
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc, instanceID, stub := newWriteStubService(t, tt.torrents)
			stub.setFiles(groupHashC, groupFile, groupExtraFile)
			if tt.setup != nil {
				tt.setup(t, svc, stub)
			}

			_, err := svc.applyRulesForInstance(t.Context(), instanceID, true, tt.rules, false)
			require.NoError(t, err)

			var gone, files []string
			for _, request := range stub.deleteRequests() {
				require.Empty(t, files, "no torrent leaves after the files of the group")
				gone = append(gone, request.hashes...)
				if request.withFiles {
					files = append(files, request.hashes...)
				}
			}
			require.ElementsMatch(t, tt.wantGone, gone)
			require.Equal(t, tt.wantFiles, files)
			require.Equal(t, tt.wantKept, deleteFilesKept(t, svc, instanceID))
		})
	}
}

func TestApplyRules_AGroupThatAFreeSpaceRuleHelpsRemoveStartsTheCooldown(t *testing.T) {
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
		"another rule removes the last torrent with the files": {"del", []string{groupHashC}, true},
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
