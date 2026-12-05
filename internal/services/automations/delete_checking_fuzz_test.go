// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"fmt"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
)

var fuzzCheckingStates = []qbt.TorrentState{qbt.TorrentStateCheckingUp, qbt.TorrentStateCheckingDl, qbt.TorrentStateCheckingResumeData}

func fuzzDeleteCondition(b byte) *models.RuleCondition {
	leaves := []*models.RuleCondition{
		{Field: FieldState, Operator: models.OperatorEqual, Value: "checking"},
		{Field: FieldState, Operator: models.OperatorEqual, Value: string(fuzzCheckingStates[int(b>>4)%len(fuzzCheckingStates)])},
		{Field: FieldProgress, Operator: models.OperatorLessThan, Value: "0.5"},
		{Field: FieldTags, Operator: models.OperatorContains, Value: "del"},
		{Field: FieldState, Operator: models.OperatorEqual, Value: "stalled_downloading"},
		{Field: FieldName, Operator: models.OperatorContains, Value: "Example"},
	}
	leaf := leaves[int(b&7)%len(leaves)]
	leaf.Negate = b&8 != 0
	return leaf
}

func FuzzDeleteNeverTriggersOnATorrentQBittorrentChecks(f *testing.F) {
	f.Add([]byte{0x00, 0x11, 0x22, 0x04}, uint8(0x00), uint8(0))
	f.Add([]byte{0x00, 0x11, 0x22}, uint8(0x01), uint8(1))
	f.Add([]byte{0x00, 0x11, 0x22, 0x13}, uint8(0x12), uint8(2))
	f.Add([]byte{0x40, 0x51, 0x62}, uint8(0x03), uint8(3))
	f.Add([]byte{0x00, 0x01}, uint8(0x0c), uint8(0))
	f.Add([]byte{0x80, 0x91, 0xa2}, uint8(0x05), uint8(2))
	f.Fuzz(func(t *testing.T, layout []byte, conditionByte, modeIndex uint8) {
		if len(layout) > 8 {
			layout = layout[:8]
		}
		states := append(slices.Clone(fuzzCheckingStates), qbt.TorrentStateStalledDl, qbt.TorrentStateUploading, qbt.TorrentStateStoppedUp, qbt.TorrentStateDownloading)
		names := []string{"Example.Show.S01E01.1080p.WEB-DL-GRP", "Example.Movie.2021.1080p.BluRay-GRP", "Other.Film.2019.2160p.WEB-GRP"}
		torrents := make([]qbt.Torrent, 0, len(layout))
		for i, b := range layout {
			name := names[int(b>>4&3)%len(names)]
			torrent := qbt.Torrent{
				Hash:        fmt.Sprintf("%040x", i+1),
				Name:        name,
				State:       states[int(b&7)%len(states)],
				Progress:    float64(b>>6) / 3,
				SavePath:    "/data",
				ContentPath: "/data/" + name,
			}
			if b&8 != 0 {
				torrent.Tags = "del"
			}
			torrents = append(torrents, torrent)
		}
		modes := []string{DeleteModeKeepFiles, DeleteModeWithFiles, DeleteModeWithFilesPreserveCrossSeeds, DeleteModeWithFilesIncludeCrossSeeds}
		rule := &models.Automation{ID: 1, Enabled: true, TrackerPattern: "*", Conditions: &models.ActionConditions{
			Delete: &models.DeleteAction{Enabled: true, Mode: modes[int(modeIndex)%len(modes)], Condition: fuzzDeleteCondition(conditionByte)},
		}}
		files := make(map[string]qbt.TorrentFiles, len(torrents))
		for _, torrent := range torrents {
			files[torrent.Hash] = qbt.TorrentFiles{{Name: torrent.Name + "/video.mkv", Size: 1_000}}
		}
		evalCtx := &EvalContext{SameInstanceContentByHash: sharingByContentPath(torrents), CrossSeedFilesByHash: files}

		selection := selectTestDeletions(t, []*models.Automation{rule}, torrents, evalCtx)
		for _, torrent := range torrents {
			if _, trigger := selection.triggers[torrent.Hash]; trigger && slices.Contains(fuzzCheckingStates, torrent.State) {
				t.Fatalf("the delete rule (%+v, mode %s) triggers on %s while qBittorrent checks it (%s)", *rule.Conditions.Delete.Condition, rule.Conditions.Delete.Mode, torrent.Hash, torrent.State)
			}
		}
	})
}
