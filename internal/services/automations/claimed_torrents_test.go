// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/pkg/infohash"
)

type fakeTransfers struct{ claimed, helper string }

func (f fakeTransfers) ClaimCheck(int) func(hash string) bool {
	return func(hash string) bool { return hash == f.claimed }
}

func (f fakeTransfers) HelperKinds(int) map[string]string {
	return map[string]string{f.helper: "transfer"}
}

func TestRulesLeaveOutTorrentsThatQuiHolds(t *testing.T) {
	const (
		claimed = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		helper  = "ffffffffffffffffffffffffffffffffffffffff"
		own     = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	)
	torrents := []stubTorrent{
		{claimed, "Example.Show.S01E01.1080p.WEB-DL-GRP", "del,mv", ""},
		{helper, "Example.Show.S01E02.1080p.WEB-DL-GRP", "del,mv,qui-transfer", ""},
		{own, "Example.Show.S01E03.1080p.WEB-DL-GRP", "del,mv,qui-transfer", ""},
	}
	transfers := fakeTransfers{claimed: claimed, helper: helper}
	newService := func(t *testing.T) (*Service, int, *stubQbt) {
		svc, instanceID, stub := newWriteStubService(t, torrents)
		svc.syncManager.SetHelperTorrents(transfers)
		svc.SetClaimedTorrents(transfers)
		return svc, instanceID, stub
	}

	tests := map[string]struct {
		rule *models.Automation
		want map[string][]string
	}{
		"delete with files": {deleteRule(DeleteModeWithFilesIncludeCrossSeeds, tagsContain("del")), map[string][]string{"delete": {own}}},
		"move":              {moveRule(""), map[string][]string{"move": {own}}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			svc, instanceID, stub := newService(t)
			_, err := svc.applyRulesForInstance(t.Context(), instanceID, true, []*models.Automation{tt.rule}, false)
			require.NoError(t, err)
			require.Equal(t, tt.want, stub.writtenHashes())

			svc, instanceID, stub = newService(t)
			rule := *tt.rule
			rule.DryRun = true
			activities, err := svc.applyRulesForInstance(t.Context(), instanceID, true, []*models.Automation{&rule}, true)
			require.NoError(t, err)
			require.Equal(t, tt.want, dryRunActivityHashes(t, svc, instanceID, activities), "dry run")
			require.Empty(t, stub.writtenHashes(), "dry run")
		})
	}

	t.Run("delete preview", func(t *testing.T) {
		svc, instanceID, _ := newService(t)
		preview, err := svc.PreviewDeleteRule(t.Context(), instanceID, deleteRule(DeleteModeWithFilesIncludeCrossSeeds, tagsContain("del")), 10, 0, "")
		require.NoError(t, err)
		hashes := make([]string, 0, len(preview.Examples))
		for _, example := range preview.Examples {
			hashes = append(hashes, example.Hash)
		}
		require.Equal(t, []string{own}, hashes)
	})
}

type gateHolds struct{ held infohash.Hash }

func (g gateHolds) HoldsAny(int) bool { return true }

func (g gateHolds) Hold(_ int, hash infohash.Hash, _ qbittorrent.Actor) error {
	if hash == g.held {
		return transfer.ErrClaimed
	}
	return nil
}

func TestARunSkipsATorrentThatTheGateHoldsAndActsOnTheRest(t *testing.T) {
	const (
		held = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		own  = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	)
	torrents := []stubTorrent{
		{held, "Example.Show.S01E01.1080p.WEB-DL-GRP", "del,mv", ""},
		{own, "Example.Show.S01E03.1080p.WEB-DL-GRP", "del,mv", ""},
	}
	heldHash, err := infohash.Parse(held)
	require.NoError(t, err)

	tests := map[string]struct {
		rule *models.Automation
		want map[string][]string
	}{
		"delete with files": {deleteRule(DeleteModeWithFilesIncludeCrossSeeds, tagsContain("del")), map[string][]string{"delete": {own}}},
		"delete":            {deleteRule(DeleteModeKeepFiles, tagsContain("del")), map[string][]string{"delete": {own}}},
		"move":              {moveRule(""), map[string][]string{"move": {own}}},
		"category":          {categoryRule(false, ""), map[string][]string{"category": {own}}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			svc, instanceID, stub := newWriteStubService(t, torrents)
			svc.syncManager.SetHolds(gateHolds{held: heldHash})

			_, err := svc.applyRulesForInstance(t.Context(), instanceID, true, []*models.Automation{tt.rule}, false)
			require.NoError(t, err)
			require.Equal(t, tt.want, stub.writtenHashes())

			activities, err := svc.activityStore.ListByInstance(t.Context(), instanceID, 100)
			require.NoError(t, err)
			var named []string
			for _, activity := range activities {
				if activity.Hash != "" {
					named = append(named, activity.Hash)
					continue
				}
				page, err := svc.GetActivityRun(t.Context(), instanceID, activity.ID, 100, 0)
				require.NoError(t, err)
				for _, item := range page.Items {
					named = append(named, item.Hash)
				}
			}
			require.Equal(t, []string{own}, named, "the activity leaves out the held torrent")
		})
	}
}

func TestWriteSkippingHeldSendsNoEmptyBatchWhenTheGateHoldsEveryHash(t *testing.T) {
	batch := []string{"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}
	hashes := make([]infohash.Hash, 0, len(batch))
	for _, raw := range batch {
		hash, err := infohash.Parse(raw)
		require.NoError(t, err)
		hashes = append(hashes, hash)
	}
	var sends [][]string
	sent, held, err := writeSkippingHeld(batch, func(batch []string) error {
		sends = append(sends, batch)
		if len(batch) == 0 {
			return errors.New("no valid torrents")
		}
		return &qbittorrent.HeldError{Hashes: hashes, Reason: transfer.ErrClaimed}
	})
	require.NoError(t, err)
	require.Empty(t, sent)
	require.Equal(t, batch, held)
	require.Equal(t, [][]string{batch}, sends)
}

func TestARunLogsARemovalOnlyForTorrentsThatTheGateLetsThrough(t *testing.T) {
	const (
		held = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		own  = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	)
	heldHash, err := infohash.Parse(held)
	require.NoError(t, err)

	tests := map[string]struct {
		ownTags string
		deleted map[string][]string
		lines   int
	}{
		"the gate holds part of the batch": {"del", map[string][]string{"delete": {own}}, 1},
		"the gate holds the whole batch":   {"", map[string][]string{}, 0},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			svc, instanceID, stub := newWriteStubService(t, []stubTorrent{
				{held, "Example.Show.S01E01.1080p.WEB-DL-GRP", "del", ""},
				{own, "Example.Show.S01E03.1080p.WEB-DL-GRP", tt.ownTags, ""},
			})
			svc.syncManager.SetHolds(gateHolds{held: heldHash})

			lines := logbudget.Count(t, func() {
				_, err := svc.applyRulesForInstance(t.Context(), instanceID, true, []*models.Automation{deleteRule(DeleteModeKeepFiles, tagsContain("del"))}, false)
				require.NoError(t, err)
			})
			require.Equal(t, tt.deleted, stub.writtenHashes())
			require.Equal(t, tt.lines, lines.Message("automations: removed torrents (files kept)"))
		})
	}
}

func TestPendingDeletesKeepTheRowOfADueTorrentThatTheGateHolds(t *testing.T) {
	seeded := map[string]time.Time{
		waitFreshHash: waitTestNow.Add(-24 * time.Hour),
		waitOldHash:   waitTestNow.Add(-8 * 24 * time.Hour),
		waitDownHash:  waitTestNow.Add(-8 * 24 * time.Hour),
	}
	held, err := infohash.Parse(waitOldHash)
	require.NoError(t, err)
	rig := newPendingRig(t, waitRunTorrents)
	rule := rig.createRule(waitDeleteRule(0, new(2*24*3600), unregisteredIs("true")))
	rig.seed(rule.ID, seeded)
	rig.svc.syncManager.SetHolds(gateHolds{held: held})

	require.Empty(t, rig.run(rule), "a held delete writes no line")
	require.Empty(t, runDeletedHashes(rig.stub))
	require.Equal(t, seeded, rig.rows())
}
