// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func blocklistWithPack(t *testing.T, torrentData string) *models.CrossSeedBlocklistStore {
	t.Helper()

	ctx := t.Context()
	db := testdb.NewMigratedSQLite(t, "crossseed-blocklist")
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := instanceStore.Create(ctx, "Test", "http://127.0.0.1:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	require.Equal(t, 1, instance.ID)

	torrentBytes, err := base64.StdEncoding.DecodeString(torrentData)
	require.NoError(t, err)
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	require.NoError(t, err)

	store := models.NewCrossSeedBlocklistStore(db)
	_, err = store.Upsert(ctx, instance.ID, meta.HashV1, "", models.BlockedTorrent{})
	require.NoError(t, err)
	return store
}

type blockedPackFixture struct {
	svc         *Service
	sm          *seasonPackSyncManager
	adds        *adderFake
	programs    programRecorder
	runs        *stubSeasonPackRunStore
	packName    string
	packHash    string
	torrentData string
	linkDir     string
}

func (f *blockedPackFixture) treeEntries(t *testing.T) []os.DirEntry {
	t.Helper()
	entries, err := os.ReadDir(f.linkDir)
	require.NoError(t, err)
	return entries
}

func newBlockedPackFixture(t *testing.T, blocked bool, programID *int) *blockedPackFixture {
	t.Helper()
	f, parts := blockedPackParts(t, blocked, programID)
	f.svc = testService(t, parts)
	return f
}

func blockedPackParts(t *testing.T, blocked bool, programID *int) (*blockedPackFixture, Parts) {
	t.Helper()

	packName := "Cool.Show.S03.1080p.WEB-DL.x264-GRP"
	packFiles := []string{
		"Cool.Show.S03E01.1080p.WEB-DL.x264-GRP.mkv",
		"Cool.Show.S03E02.1080p.WEB-DL.x264-GRP.mkv",
		"Cool.Show.S03E03.1080p.WEB-DL.x264-GRP.mkv",
		"Cool.Show.S03E04.1080p.WEB-DL.x264-GRP.mkv",
	}
	torrentBytes := createTestTorrent(t, packName, packFiles, 262144)
	torrentData := base64.StdEncoding.EncodeToString(torrentBytes)
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	require.NoError(t, err)

	inst := &models.Instance{
		ID: 1, Name: "Test", IsActive: true,
		HasLocalFilesystemAccess: true,
		UseHardlinks:             true,
		HardlinkBaseDir:          t.TempDir(),
	}
	mediaDir := t.TempDir()
	episodeTorrents := make([]qbt.Torrent, 0, len(packFiles))
	for i, file := range packFiles {
		require.NoError(t, os.WriteFile(filepath.Join(mediaDir, file), []byte("episode"), 0o600))
		episodeTorrents = append(episodeTorrents, qbt.Torrent{
			Hash: fmt.Sprintf("e%02d", i+1), Name: strings.TrimSuffix(file, ".mkv"), ContentPath: filepath.Join(mediaDir, file), Progress: 1.0,
		})
	}

	baseSM := newMultiFakeSyncManager(
		map[int][]qbt.Torrent{inst.ID: episodeTorrents},
		map[int]*models.Instance{inst.ID: inst},
	)
	baseSM.files = seasonPackEpisodeFiles(t, torrentData, "e01", "e02", "e03", "e04")

	f := &blockedPackFixture{
		sm:          &seasonPackSyncManager{fakeSyncManager: baseSM},
		runs:        &stubSeasonPackRunStore{},
		packName:    packName,
		packHash:    meta.HashV1.String(),
		torrentData: torrentData,
		linkDir:     inst.HardlinkBaseDir,
	}
	instanceStore := &fakeInstanceStore{instances: map[int]*models.Instance{inst.ID: inst}}
	f.adds = &adderFake{serviceSync: f.sm}
	parts := Parts{
		Instances:      instanceStore,
		Sync:           f.adds,
		SeasonPackRuns: f.runs,
		Settings: fixedSettings{settings: &models.CrossSeedAutomationSettings{
			SeasonPackEnabled:           true,
			SeasonPackAutomationEnabled: true,
			SeasonPackCoverageThreshold: 0.75,
			RunExternalProgramID:        programID,
		}},
		BackendPool: fsops.NewPool(instanceStore, local.NewBackend()),
	}
	if blocked {
		parts.Blocklist = blocklistWithPack(t, torrentData)
	}
	if programID != nil {
		parts.Sync = &listsTorrentAfterAttempt{serviceSync: f.adds, torrent: qbt.Torrent{Hash: f.packHash}}
		parts.ProgramRunner = &f.programs
	}
	return f, parts
}

func TestApplySeasonPackWebhook_SkipsBlocklistedPack(t *testing.T) {
	for _, blocked := range []bool{true, false} {
		t.Run(fmt.Sprintf("blocked=%v", blocked), func(t *testing.T) {
			f := newBlockedPackFixture(t, blocked, nil)

			resp, err := f.svc.ApplySeasonPackWebhook(t.Context(), &SeasonPackApplyRequest{
				TorrentName: f.packName, TorrentData: f.torrentData, InstanceIDs: []int{1},
			})
			require.NoError(t, err)

			if !blocked {
				require.True(t, resp.Applied, "%+v", resp)
				require.Len(t, f.adds.added, 1)
				return
			}
			require.False(t, resp.Applied)
			require.Equal(t, "blocked", resp.Reason)
			require.Empty(t, f.treeEntries(t), "a blocked pack must not build a link tree")
			require.Empty(t, f.adds.added)
			require.Len(t, f.runs.runs, 1)
			require.Equal(t, "blocked", f.runs.runs[0].Reason)
			require.Equal(t, "skipped", f.runs.runs[0].Status)
		})
	}
}

func TestCrossSeed_SeasonPackDiversionHonorsBlocklist(t *testing.T) {
	for _, blocked := range []bool{true, false} {
		t.Run(fmt.Sprintf("blocked=%v", blocked), func(t *testing.T) {
			f := newBlockedPackFixture(t, blocked, nil)

			resp, err := f.svc.CrossSeed(t.Context(), &CrossSeedRequest{
				TorrentData:            f.torrentData,
				TargetInstanceIDs:      []int{1},
				FindIndividualEpisodes: true,
			})
			require.NoError(t, err)

			require.Equal(t, !blocked, resp.Success)
			if blocked {
				require.Empty(t, f.treeEntries(t), "a blocked pack must not build a link tree")
				require.Empty(t, f.adds.added)
			} else {
				require.Len(t, f.adds.added, 1)
			}
		})
	}
}

func addUnblockedInstanceB(t *testing.T, f *blockedPackFixture) {
	t.Helper()
	instB := &models.Instance{
		ID: 2, Name: "B", IsActive: true,
		HasLocalFilesystemAccess: true,
		UseHardlinks:             true,
		HardlinkBaseDir:          t.TempDir(),
	}
	f.svc.instanceStore.(*fakeInstanceStore).instances[instB.ID] = instB
	fsm := f.sm.fakeSyncManager
	torrents := slices.Clone(fsm.all[1])
	fsm.all[instB.ID] = torrents
	fsm.cached[instB.ID] = buildCrossInstanceViews(instB, torrents)
}

func TestApplySeasonPackWebhook_BlockedOnOneInstanceAppliesOnAnother(t *testing.T) {
	f := newBlockedPackFixture(t, true, nil)
	addUnblockedInstanceB(t, f)

	resp, err := f.svc.ApplySeasonPackWebhook(t.Context(), &SeasonPackApplyRequest{
		TorrentName: f.packName, TorrentData: f.torrentData, InstanceIDs: []int{1, 2},
	})
	require.NoError(t, err)
	require.True(t, resp.Applied, "%+v", resp)
	require.Len(t, f.adds.added, 1)
	require.Equal(t, 2, f.adds.instanceIDs[0])
}

func TestApplySeasonPackWebhook_BlockedAndSeededIsAlreadyExists(t *testing.T) {
	f := newBlockedPackFixture(t, true, nil)
	addUnblockedInstanceB(t, f)
	f.adds.existing = &qbt.Torrent{Hash: f.packHash, Name: f.packName, Progress: 1}
	f.adds.existingOn = 1

	resp, err := f.svc.ApplySeasonPackWebhook(t.Context(), &SeasonPackApplyRequest{
		TorrentName: f.packName, TorrentData: f.torrentData, InstanceIDs: []int{1, 2},
	})
	require.NoError(t, err)
	require.Equal(t, "already_exists", resp.Reason, "%+v", resp)
	require.Empty(t, f.adds.added)
}

func TestSeasonPackAdds_RunExternalProgramOnSuccessOnly(t *testing.T) {
	add := func(ctx context.Context, f *blockedPackFixture) error {
		_, err := f.svc.ApplySeasonPackWebhook(ctx, &SeasonPackApplyRequest{
			TorrentName: f.packName, TorrentData: f.torrentData, InstanceIDs: []int{1},
		})
		return err
	}
	assemble := func(ctx context.Context, f *blockedPackFixture) error {
		_, err := f.svc.CrossSeed(ctx, &CrossSeedRequest{
			TorrentData: f.torrentData, TargetInstanceIDs: []int{1}, FindIndividualEpisodes: true,
		})
		return err
	}
	tests := []struct {
		name    string
		run     func(context.Context, *blockedPackFixture) error
		blocked bool
		addErr  error
		ran     bool
	}{
		{name: "apply webhook", run: add, ran: true},
		{name: "automatic assembly", run: assemble, ran: true},
		{name: "apply webhook refused", run: add, blocked: true},
		{name: "automatic assembly refused", run: assemble, blocked: true},
		{name: "apply webhook add failed", run: add, addErr: errors.New("add failed")},
		{name: "automatic assembly add failed", run: assemble, addErr: errors.New("add failed")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := newBlockedPackFixture(t, tt.blocked, new(testProgramID))
			f.adds.addErr = tt.addErr

			if tt.blocked {
				require.NoError(t, tt.run(t.Context(), f))
			} else {
				synctest.Test(t, func(t *testing.T) {
					require.NoError(t, tt.run(t.Context(), f))
					synctest.Wait()
				})
			}

			want := []string(nil)
			if tt.ran {
				want = []string{programRun(testProgramID, 1, f.packHash)}
			}
			require.Equal(t, want, f.programs.ran())
		})
	}
}

func TestApplySeasonPackWebhook_BlocklistReadFails(t *testing.T) {
	f, parts := blockedPackParts(t, false, nil)
	parts.Blocklist = models.NewCrossSeedBlocklistStore(closedDB(t))
	f.svc = testService(t, parts)

	resp, err := f.svc.ApplySeasonPackWebhook(t.Context(), &SeasonPackApplyRequest{
		TorrentName: f.packName, TorrentData: f.torrentData, InstanceIDs: []int{1},
	})
	require.NoError(t, err)
	require.Equal(t, "blocklist_check_failed", resp.Reason)
	require.Equal(t, "failed to check cross-seed blocklist on instance 1: sql: database is closed", resp.Message)
	require.Empty(t, f.treeEntries(t), "a failed check must not build a link tree")
	require.Empty(t, f.adds.added)
	require.Len(t, f.runs.runs, 1)
	require.Equal(t, "blocklist_check_failed", f.runs.runs[0].Reason)
}
