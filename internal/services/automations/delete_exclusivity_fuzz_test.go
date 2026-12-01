// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/fsops"
	localbackend "github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func newFuzzWriteStubService(t *testing.T, template string, torrents []stubTorrent) (*Service, int, *stubQbt) {
	t.Helper()
	stub, sharing := newWriteStub(t, torrents)

	dir, err := os.MkdirTemp(filepath.Dir(template), "run")
	require.NoError(t, err)
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	body, err := os.ReadFile(template)
	require.NoError(t, err)
	path := filepath.Join(dir, "qui.db")
	require.NoError(t, os.WriteFile(path, body, 0o600))
	db, err := database.New(path, "")
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	instanceStore, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	instance, err := instanceStore.Create(t.Context(), "stub", stub.url, "", "", nil, nil, false, new(stub.localFS))
	require.NoError(t, err)
	clearHardlinkIndex := func() {
		globalHardlinkIndexCache.mu.Lock()
		delete(globalHardlinkIndexCache.indices, instance.ID)
		globalHardlinkIndexCache.mu.Unlock()
	}
	clearHardlinkIndex()
	t.Cleanup(clearHardlinkIndex)

	clientPool, err := qbittorrent.NewClientPool(instanceStore, models.NewInstanceErrorStore(db), time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clientPool.Close() })
	svc := NewService(Config{ApplyTimeout: DefaultConfig().ApplyTimeout}, instanceStore, models.NewAutomationStore(db), models.NewAutomationActivityStore(db),
		nil, qbittorrent.NewSyncManager(clientPool, nil), nil, nil, sharedFilesMatcher{sharing: sharing}, fsops.NewPool(instanceStore, localbackend.NewBackend()))
	return svc, instance.ID, stub
}

func fuzzOtherActionRule(b byte) *models.Automation {
	switch b % 7 {
	case 0:
		return moveRule("")
	case 1:
		return moveRule(GroupReleaseItem)
	case 2:
		return categoryRule(true, "")
	case 3:
		return categoryRule(false, GroupCrossSeedContentSavePath)
	case 4:
		return &models.Automation{
			ID: 2, Name: "tag", TrackerPattern: "*", Enabled: true, SortOrder: 2,
			Conditions: &models.ActionConditions{Tags: []*models.TagAction{{Enabled: true, Tags: []string{"seen"}, Mode: "add", IncludeCrossSeeds: true, Condition: tagsContain("del")}}},
		}
	case 5:
		rule := moveRule("")
		rule.Conditions.Tags = []*models.TagAction{{Enabled: true, Tags: []string{"moved"}, Mode: "add", Condition: tagsContain("mv")}}
		rule.Conditions.Category = &models.CategoryAction{Enabled: true, Category: "newcat", Condition: tagsContain("mv")}
		return rule
	default:
		return categoryRule(true, GroupCrossSeedContentSavePath)
	}
}

func FuzzRunGivesATorrentItDeletesNoOtherAction(f *testing.F) {
	f.Add([]byte{0x01, 0x02}, uint8(0), uint8(0), false)
	f.Add([]byte{0x13, 0x22}, uint8(1), uint8(1), false)
	f.Add([]byte{0x01, 0x02}, uint8(0), uint8(2), false)
	f.Add([]byte{0x03, 0x02}, uint8(0), uint8(3), false)
	f.Add([]byte{0x01, 0x02}, uint8(0), uint8(4), false)
	f.Add([]byte{0x01, 0x02, 0x12}, uint8(3), uint8(5), false)
	f.Add([]byte{0x01, 0x02}, uint8(0), uint8(0), true)
	f.Add([]byte{0x01, 0x02}, uint8(0), uint8(2), true)
	f.Add([]byte{0x03, 0x02}, uint8(0), uint8(3), true)
	f.Add([]byte{0x01, 0x02, 0x12}, uint8(3), uint8(5), true)
	f.Add([]byte{0x03, 0x02, 0x22}, uint8(4), uint8(6), false)
	template := testdb.CloneMigratedSQLite(f, "template")
	f.Fuzz(func(t *testing.T, layout []byte, modeIndex, otherIndex uint8, dryRun bool) {
		if len(layout) == 0 || len(layout) > 5 {
			t.Skip()
		}
		names := []string{"Example.Show.S01E01.1080p.WEB-DL-GRP", "Example.Movie.2021.1080p.BluRay.x264-GRP", "Example.Movie.2021.2160p.BluRay.x265-GRP"}
		torrents := make([]stubTorrent, 0, len(layout))
		for i, b := range layout {
			var tags []string
			if b&1 != 0 {
				tags = append(tags, "del")
			}
			if b&2 != 0 {
				tags = append(tags, "mv")
			}
			tracker := ""
			if b&4 != 0 {
				tracker = "https://a.example/announce"
			}
			torrents = append(torrents, stubTorrent{
				hash:    fmt.Sprintf("%040x", i+1),
				name:    names[int(b>>4)%len(names)],
				tags:    strings.Join(tags, ","),
				tracker: tracker,
			})
		}
		modes := []string{DeleteModeKeepFiles, DeleteModeWithFiles, DeleteModeWithFilesPreserveCrossSeeds, DeleteModeWithFilesIncludeCrossSeeds, DeleteModeKeepFiles}
		del := deleteRule(modes[int(modeIndex)%len(modes)], tagsContain("del"))
		if int(modeIndex)%len(modes) == len(modes)-1 {
			del.Conditions.Delete.GroupID = GroupCrossSeedContentSavePath
		}
		rules := []*models.Automation{del, fuzzOtherActionRule(otherIndex)}

		svc, instanceID, stub := newFuzzWriteStubService(t, template, torrents)
		var acted map[string][]string
		if dryRun {
			for i, rule := range rules {
				dryRunRule := *rule
				dryRunRule.DryRun = true
				rules[i] = &dryRunRule
			}
			activities, err := svc.applyRulesForInstance(t.Context(), instanceID, true, rules, true)
			require.NoError(t, err)
			acted = dryRunActivityHashes(t, svc, instanceID, activities)
		} else {
			_, err := svc.applyRulesForInstance(t.Context(), instanceID, true, rules, false)
			require.NoError(t, err)
			acted = stub.writtenHashes()
		}
		for action, hashes := range acted {
			if action == "delete" {
				continue
			}
			for _, hash := range hashes {
				if slices.Contains(acted["delete"], hash) {
					t.Fatalf("the run (dry run %t) deletes %s and also gives it a %s action: %v", dryRun, hash, action, acted)
				}
			}
		}
	})
}
