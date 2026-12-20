// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	groupHashA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	groupHashB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	groupHashC = "cccccccccccccccccccccccccccccccccccccccc"
	groupHashD = "dddddddddddddddddddddddddddddddddddddddd"
	groupHashE = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

	groupName = "Quiet.Coast.2020.1080p.BluRay.x264-GRP"
	otherName = "Silent.Shore.2021.1080p.BluRay.x264-GRP"

	groupEntry     = `{"name":"Quiet.Coast.2020.1080p.BluRay.x264-GRP","ratio":2,"progress":1,"size":1000,"state":"stoppedUP","save_path":"/data/old","content_path":"/data/old/Quiet.Coast.2020.1080p.BluRay.x264-GRP.mkv","tags":""}`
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

func withoutStubTorrents(torrents string, hashes []string) string {
	var byHash map[string]json.RawMessage
	if err := json.Unmarshal([]byte(torrents), &byHash); err != nil {
		return torrents
	}
	for _, hash := range hashes {
		delete(byHash, hash)
	}
	out, err := json.Marshal(byHash)
	if err != nil {
		return torrents
	}
	return string(out)
}

func withStubTorrent(torrents, hash, entry string) string {
	var byHash map[string]json.RawMessage
	if err := json.Unmarshal([]byte(torrents), &byHash); err != nil {
		return torrents
	}
	byHash[hash] = json.RawMessage(entry)
	out, err := json.Marshal(byHash)
	if err != nil {
		return torrents
	}
	return string(out)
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
		if activity.Action != models.ActivityActionDeletedCondition && activity.Action != models.ActivityActionDeleteFailed {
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
			name:     "qBittorrent refuses to remove one of the first torrents",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, svc *Service, stub *stubQbt) {
				svc.cfg.MaxBatchHashes = 1
				stub.refuse = refuseDeleteOf(groupHashA)
			},
			wantGone: []string{groupHashB, groupHashC},
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "qBittorrent refuses to remove the last torrent",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.refuse = refuseDeleteOf(groupHashC)
			},
			wantGone: []string{groupHashA, groupHashB},
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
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
			name:     "a cross-seed arrives while the run removes the group",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) {
					stub.torrents = withStubTorrent(stub.torrents, groupHashE, groupEntry)
				}
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "a torrent with no subfolder arrives in the save path while the run removes the group",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) {
					stub.torrents = withStubTorrent(stub.torrents, groupHashE, strings.ReplaceAll(groupEntry, "/"+groupName+".mkv", ""))
				}
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "a torrent arrives inside the path of the group while the run removes the group",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) {
					stub.torrents = withStubTorrent(stub.torrents, groupHashE, strings.ReplaceAll(groupEntry, groupName+".mkv", groupName+".mkv/Extras"))
				}
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "a torrent that the run keeps moves into the path of the group while the run removes the group",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) {
					stub.torrents = withStubTorrent(stub.torrents, groupHashD, groupEntry)
				}
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "qBittorrent still moves a torrent that the run keeps into the path of the group",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				elsewhere := strings.ReplaceAll(groupEntry, "/data/old", "/other")
				stub.torrents = withStubTorrent(stub.torrents, groupHashD, elsewhere)
				stub.afterWrite = func(string, url.Values) {
					moving := strings.Replace(elsewhere, `"save_path":"/other"`, `"save_path":"/data/old"`, 1)
					stub.torrents = withStubTorrent(stub.torrents, groupHashD, moving)
				}
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "the last torrent moves while the run removes the group",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) {
					stub.torrents = withStubTorrent(stub.torrents, groupHashC, strings.ReplaceAll(groupEntry, "/data/old", "/other"))
				}
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "another torrent is moving while the run removes the group",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) {
					stub.torrents = withStubTorrent(stub.torrents, groupHashD, strings.NewReplacer(groupName, otherName, "stoppedUP", "moving").Replace(groupEntry))
				}
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "the last torrent is added again while the run removes the group",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) {
					stub.torrents = withStubTorrent(stub.torrents, groupHashC, strings.Replace(groupEntry, `{`, `{"added_on":1700000000,`, 1))
				}
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "a torrent of another release arrives while the run removes the group",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) {
					stub.torrents = withStubTorrent(stub.torrents, groupHashE, strings.ReplaceAll(groupEntry, groupName, otherName+".REPACK"))
				}
			},
			wantGone:  all,
			wantFiles: []string{groupHashC},
			wantKept:  map[string]bool{groupHashA: false, groupHashB: false, groupHashC: false},
		},
		{
			name:     "qBittorrent accepts the removal of one of the first torrents and keeps the torrent",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) {
					stub.torrents = withStubTorrent(stub.torrents, groupHashA, groupEntry)
				}
			},
			wantGone: all,
			wantKept: map[string]bool{groupHashA: true, groupHashB: true, groupHashC: true},
		},
		{
			name:     "qui cannot read the instance again before it removes the files",
			torrents: group("del", "del", "del"),
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.afterWrite = func(string, url.Values) { stub.maindata = "{" }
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
			name:     "a missing last torrent shares a batch with a successful delete",
			torrents: []stubTorrent{{groupHashA, groupName, "del", ""}, {groupHashC, groupName, "del", ""}, {groupHashB, otherName, "del", ""}, {groupHashD, otherName, "del", ""}},
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.setFiles(groupHashD, strings.ReplaceAll(groupFile, groupName, otherName), strings.ReplaceAll(groupExtraFile, groupName, otherName))
				stub.afterWrite = func(_ string, form url.Values) {
					if form.Get("deleteFiles") == "false" {
						stub.torrents = withoutStubTorrents(stub.torrents, []string{groupHashC})
					}
				}
			},
			wantGone:  []string{groupHashA, groupHashB, groupHashD},
			wantFiles: []string{groupHashD},
			wantKept:  map[string]bool{groupHashA: true, groupHashB: false, groupHashD: false},
		},
		{
			name:     "no torrent can remove both shared extras",
			torrents: []stubTorrent{{groupHashA, groupName, "del", ""}, {groupHashB, groupName, "del", ""}, {groupHashC, groupName, "del", ""}, {groupHashD, groupName, "del", ""}},
			rules:    one,
			setup: func(_ *testing.T, _ *Service, stub *stubQbt) {
				stub.setFiles(groupHashA, groupFile, groupExtraFile)
				stub.setFiles(groupHashB, groupFile, groupExtraFile)
				for _, hash := range []string{groupHashC, groupHashD} {
					stub.setFiles(hash, groupFile, strings.Replace(groupExtraFile, ".nfo", ".srt", 1))
				}
			},
			wantKept: map[string]bool{},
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

func TestApplyRules_TheWarningOfGroupsThatKeepTheirFilesDoesNotGrowWithTheGroups(t *testing.T) {
	run := func(groups int, refuse bool) logbudget.Lines {
		torrents := make([]stubTorrent, 0, 2*groups)
		for i := range groups {
			name := fmt.Sprintf("Quiet.Coast.S01E%02d.1080p.WEB-DL-GRP", i+1)
			torrents = append(torrents,
				stubTorrent{fmt.Sprintf("%040x", 0xa000+i), name, "del", ""},
				stubTorrent{fmt.Sprintf("%040x", 0xb000+i), name, "del", ""},
			)
		}
		svc, instanceID, stub := newWriteStubService(t, torrents)
		stub.refuse = func(path string, _ url.Values) bool { return refuse && path == "torrents/delete" }

		return logbudget.CountWhere(t, func(text string) bool { return strings.Contains(text, "a torrent that shares them stayed") }, func() {
			_, err := svc.applyRulesForInstance(t.Context(), instanceID, true, []*models.Automation{preserveRule(1, "del")}, false)
			require.NoError(t, err)
		})
	}
	small, large := run(2, true), run(30, true)
	require.NotEmpty(t, small)
	logbudget.AssertFlat(t, small, large)
	require.Empty(t, run(2, false), "a run that removes each group whole writes no warning")
}

func TestApplyRules_TheFirstTorrentsOfAGroupGetTheirActivityEntriesWhenTheRunIsCancelled(t *testing.T) {
	svc, instanceID, stub := newWriteStubService(t, []stubTorrent{
		{groupHashA, groupName, "del", ""},
		{groupHashB, groupName, "del", ""},
		{groupHashC, groupName, "del", ""},
	})
	stub.setFiles(groupHashC, groupFile, groupExtraFile)
	ctx, cancel := context.WithCancel(t.Context())
	stub.afterWrite = func(_ string, form url.Values) {
		if form.Get("deleteFiles") == "true" {
			cancel()
		}
	}

	_, _ = svc.applyRulesForInstance(ctx, instanceID, true, []*models.Automation{preserveRule(1, "del")}, false)

	kept := deleteFilesKept(t, svc, instanceID)
	require.Contains(t, kept, groupHashA)
	require.Contains(t, kept, groupHashB)
}

func TestPreservePreviewAndDryRunShowWhichFilesStay(t *testing.T) {
	svc, id, _ := newWriteStubService(t, []stubTorrent{
		{groupHashA, groupName, "del", ""}, {groupHashB, groupName, "del", ""},
		{groupHashC, otherName, "del", ""}, {groupHashD, otherName, "keep", ""},
	})
	rule := preserveRule(1, "del")
	want := map[string]bool{groupHashA: false, groupHashB: false, groupHashC: true}
	preview, err := svc.PreviewDeleteRule(t.Context(), id, rule, 100, 0, "needed")
	require.NoError(t, err)
	rows := make(map[string]bool)
	for _, item := range preview.Examples {
		require.NotNil(t, item.FilesKept)
		rows[item.Hash] = *item.FilesKept
	}
	require.Equal(t, want, rows)
	activities, err := svc.ApplyRuleDryRun(t.Context(), id, rule)
	require.NoError(t, err)
	clear(rows)
	for _, a := range activities {
		var details struct {
			FilesKept *bool `json:"filesKept"`
		}
		require.NoError(t, json.Unmarshal(a.Details, &details))
		require.NotNil(t, details.FilesKept)
		page, err := svc.GetActivityRun(t.Context(), id, a.ID, 100, 0)
		require.NoError(t, err)
		for _, item := range page.Items {
			rows[item.Hash] = *details.FilesKept
		}
	}
	require.Equal(t, want, rows)
}
