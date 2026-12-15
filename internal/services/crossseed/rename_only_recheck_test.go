// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/infohash"
)

type renameOnlySyncManager struct {
	*reflinkFallbackSafetySyncManager
	bulkActions []string
}

func (m *renameOnlySyncManager) BulkAction(_ context.Context, _ int, hashes []string, action string) error {
	for _, h := range hashes {
		m.bulkActions = append(m.bulkActions, action+":"+h)
	}
	return nil
}

func (m *renameOnlySyncManager) RecheckAdded(ctx context.Context, instanceID int, hashes []infohash.Hash) error {
	return m.BulkAction(ctx, instanceID, hashStrings(hashes), "recheck")
}

func (m *renameOnlySyncManager) RenameTorrentFile(_ context.Context, _ int, hash, oldPath, newPath string, _ qbittorrent.Actor) error {
	key := hash
	files := m.files[key]
	for i := range files {
		if files[i].Name == oldPath {
			files[i].Name = newPath
		}
	}
	m.files[key] = files
	return nil
}

const (
	renameOnlySourceFile    = "Example.Film.2024.2160p.WEB-DL.DDP5.1.Atmos.DoVi.HDR10.H.265-EXGRP.mkv"
	renameOnlyCandidateFile = "Example.Film.2024.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR10.H.265-EXGRP.mkv"
	renameOnlySize          = int64(12_240_306_439)
)

func newRenameOnlyService(t *testing.T, instance *models.Instance, matchedHash, matchedName string, candidateFiles qbt.TorrentFiles, newHash string, sourceFiles qbt.TorrentFiles) (*Service, *renameOnlySyncManager, CrossSeedCandidate) {
	t.Helper()

	sync, source := renameOnlySource(matchedHash, matchedName, candidateFiles, newHash, sourceFiles)
	service := renameService(t, instance, Parts{Sync: sync})
	return service, sync, renameCandidate(instance, source)
}

func renameCandidate(instance *models.Instance, source *qbt.Torrent) CrossSeedCandidate {
	return CrossSeedCandidate{
		InstanceID:   instance.ID,
		InstanceName: "Test",
		Torrents:     []*qbt.Torrent{source},
	}
}

func renameService(t *testing.T, instance *models.Instance, p Parts) *Service {
	t.Helper()
	return testService(t, renameParts(instance, p))
}

func renameParts(instance *models.Instance, p Parts) Parts {
	p.Instances = &reflinkFallbackSafetyInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}}
	p.Settler = idleSettler(p.Sync)
	return p
}

func renameOnlySource(matchedHash, matchedName string, candidateFiles qbt.TorrentFiles, newHash string, sourceFiles qbt.TorrentFiles) (*renameOnlySyncManager, *qbt.Torrent) {
	matchedTorrent := qbt.Torrent{
		Hash:        matchedHash,
		Name:        matchedName,
		Progress:    1.0,
		Category:    "movies",
		ContentPath: "/downloads/movies/" + matchedName,
	}

	sync := &renameOnlySyncManager{
		reflinkFallbackSafetySyncManager: &reflinkFallbackSafetySyncManager{
			files: map[string]qbt.TorrentFiles{
				matchedHash: candidateFiles,
				newHash:     sourceFiles,
			},
			props: map[string]*qbt.TorrentProperties{
				matchedHash: {SavePath: "/downloads/movies"},
			},
		},
	}

	return sync, &matchedTorrent
}

func TestProcessCrossSeedCandidate_RenameOnlySingleFileSkipsRecheckSkip(t *testing.T) {
	t.Parallel()

	instance := &models.Instance{ID: 1}
	sourceFiles := qbt.TorrentFiles{{Name: renameOnlySourceFile, Size: renameOnlySize}}
	candidateFiles := qbt.TorrentFiles{{Name: renameOnlyCandidateFile, Size: renameOnlySize}}
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	service, sync, candidate := newRenameOnlyService(t, instance, "matchedhash", renameOnlyCandidateFile, candidateFiles, newHash, sourceFiles)

	startPaused := false
	req := &CrossSeedRequest{SkipRecheck: true, StartPaused: &startPaused}

	result := service.processCrossSeedCandidate(context.Background(), candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, renameOnlySourceFile, req, service.releaseCache.Parse(renameOnlySourceFile), sourceFiles, nil, nil)

	require.True(t, result.Success, "message: %s", result.Message)
	require.Equal(t, runresult.Added, result.Status)
	require.Contains(t, sync.bulkActions, "resume:"+newHash)
	for _, action := range sync.bulkActions {
		require.NotContains(t, action, "recheck:", "rename-only exact-size add must not recheck")
	}
	require.Equal(t, renameOnlyCandidateFile, sync.files[newHash][0].Name, "file entry must be renamed to the on-disk name")
}

func TestProcessCrossSeedCandidate_RenameOnlyLinkFallbackSkipsRecheckSkip(t *testing.T) {
	t.Parallel()

	instance := &models.Instance{
		ID:                       1,
		UseReflinks:              true,
		FallbackToRegularMode:    true,
		HasLocalFilesystemAccess: true,
		HardlinkBaseDir:          "",
	}
	sourceFiles := qbt.TorrentFiles{{Name: renameOnlySourceFile, Size: renameOnlySize}}
	candidateFiles := qbt.TorrentFiles{{Name: renameOnlyCandidateFile, Size: renameOnlySize}}
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	service, sync, candidate := newRenameOnlyService(t, instance, "matchedhash", renameOnlyCandidateFile, candidateFiles, newHash, sourceFiles)

	req := &CrossSeedRequest{SkipRecheck: true}

	result := service.processCrossSeedCandidate(context.Background(), candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, renameOnlySourceFile, req, service.releaseCache.Parse(renameOnlySourceFile), sourceFiles, nil, nil)

	require.True(t, result.Success, "message: %s", result.Message)
	require.Equal(t, runresult.Added, result.Status)
	require.NotContains(t, result.Message, "full recheck required")
	require.Contains(t, sync.bulkActions, "resume:"+newHash)
	for _, action := range sync.bulkActions {
		require.NotContains(t, action, "recheck:")
	}
}

func TestProcessCrossSeedCandidate_ExactLinkFullRecheckFallback(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name        string
		skipRecheck bool
		extraFile   bool
		wantStatus  string
		wantAction  string
	}{
		{name: "skip recheck adds and resumes", skipRecheck: true, wantStatus: "added", wantAction: "resume:"},
		{name: "recheck adds paused and rechecks", wantStatus: "added", wantAction: "recheck:"},
		{name: "skip recheck with extra file skips", skipRecheck: true, extraFile: true, wantStatus: "skipped_recheck"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			instance := &models.Instance{
				ID:                       1,
				UseReflinks:              true,
				FallbackToRegularMode:    true,
				HasLocalFilesystemAccess: true,
				HardlinkBaseDir:          t.TempDir(),
			}
			sourceFiles := qbt.TorrentFiles{{Name: renameOnlyCandidateFile, Size: renameOnlySize}}
			if tt.extraFile {
				sourceFiles = append(sourceFiles, qbt.TorrentFile{Name: "Example.Film.2024.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR10.H.265-EXGRP.nfo", Size: 700})
			}
			candidateFiles := qbt.TorrentFiles{{Name: renameOnlyCandidateFile, Size: renameOnlySize}}
			newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
			sync, source := renameOnlySource("matchedhash", renameOnlyCandidateFile, candidateFiles, newHash, sourceFiles)
			candidate := renameCandidate(instance, source)
			parts := renameParts(instance, Parts{Sync: sync})
			parts.BackendPool = fsops.NewPool(parts.Instances, local.NewBackend())
			service := testService(t, parts)

			req := &CrossSeedRequest{SkipRecheck: tt.skipRecheck}

			result := service.processCrossSeedCandidate(t.Context(), candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, renameOnlyCandidateFile, req, service.releaseCache.Parse(renameOnlyCandidateFile), sourceFiles, nil, nil)

			require.Equal(t, tt.wantStatus, result.Status.String(), "message: %s", result.Message)
			if tt.wantAction == "" {
				require.Nil(t, sync.addTorrentOpts, "AddTorrent must not be called")
				return
			}
			require.Equal(t, []string{tt.wantAction + newHash}, sync.bulkActions)
		})
	}
}

func TestProcessCrossSeedCandidate_RenameOnlyStillRechecksWithoutSkipRecheck(t *testing.T) {
	t.Parallel()

	instance := &models.Instance{ID: 1}
	sourceFiles := qbt.TorrentFiles{{Name: renameOnlySourceFile, Size: renameOnlySize}}
	candidateFiles := qbt.TorrentFiles{{Name: renameOnlyCandidateFile, Size: renameOnlySize}}
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	service, sync, candidate := newRenameOnlyService(t, instance, "matchedhash", renameOnlyCandidateFile, candidateFiles, newHash, sourceFiles)

	req := &CrossSeedRequest{SkipRecheck: false, SkipAutoResume: true}

	result := service.processCrossSeedCandidate(context.Background(), candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, renameOnlySourceFile, req, service.releaseCache.Parse(renameOnlySourceFile), sourceFiles, nil, nil)

	require.True(t, result.Success, "message: %s", result.Message)
	require.Equal(t, runresult.Added, result.Status)
	require.Contains(t, sync.bulkActions, "recheck:"+newHash)
}

func TestProcessCrossSeedCandidate_SkipRecheckStillSkipsNonRenameOnly(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name           string
		sourceFiles    qbt.TorrentFiles
		candidateFiles qbt.TorrentFiles
		matchedName    string
		wantStatus     string
	}{
		{
			name:        "episode into season pack still skips",
			sourceFiles: qbt.TorrentFiles{{Name: "Example.Show.S01E01.2160p.WEB-DL.DDP5.1.DV.H.265-EXGRP.mkv", Size: renameOnlySize}},
			candidateFiles: qbt.TorrentFiles{
				{Name: "Example.Show.S01.2160p.WEB-DL.DDP5.1.DoVi.H.265-EXGRP/Example.Show.S01E01.2160p.WEB-DL.DDP5.1.DoVi.H.265-EXGRP.mkv", Size: renameOnlySize},
				{Name: "Example.Show.S01.2160p.WEB-DL.DDP5.1.DoVi.H.265-EXGRP/Example.Show.S01E02.2160p.WEB-DL.DDP5.1.DoVi.H.265-EXGRP.mkv", Size: renameOnlySize - 5},
			},
			matchedName: "Example.Show.S01.2160p.WEB-DL.DDP5.1.DoVi.H.265-EXGRP",
			wantStatus:  "skipped_recheck",
		},
		{
			name: "genuine extra file still skips",
			sourceFiles: qbt.TorrentFiles{
				{Name: renameOnlySourceFile, Size: renameOnlySize},
				{Name: "Example.Film.2024.2160p.WEB-DL.DDP5.1.Atmos.DoVi.HDR10.H.265-EXGRP.nfo", Size: 700},
			},
			candidateFiles: qbt.TorrentFiles{{Name: renameOnlyCandidateFile, Size: renameOnlySize}},
			wantStatus:     "skipped_recheck",
		},
		{
			name: "same-size ambiguity still skips",
			sourceFiles: qbt.TorrentFiles{
				{Name: "Example.Show.S01/Example.Show.S01E01.2160p.DV.WEB-DL-EXGRP.mkv", Size: renameOnlySize},
				{Name: "Example.Show.S01/Example.Show.S01E02.2160p.DV.WEB-DL-EXGRP.mkv", Size: renameOnlySize},
			},
			candidateFiles: qbt.TorrentFiles{
				{Name: "Example.Show.S01/Example.Show.S01E01.2160p.DoVi.WEB-DL-EXGRP.mkv", Size: renameOnlySize},
				{Name: "Example.Show.S01/Example.Show.S01E02.2160p.DoVi.WEB-DL-EXGRP.mkv", Size: renameOnlySize},
			},
			wantStatus: "skipped_recheck",
		},
		{
			name:           "size mismatch still rejects",
			sourceFiles:    qbt.TorrentFiles{{Name: renameOnlySourceFile, Size: renameOnlySize}},
			candidateFiles: qbt.TorrentFiles{{Name: renameOnlyCandidateFile, Size: renameOnlySize + 1}},
			wantStatus:     "rejected",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			instance := &models.Instance{ID: 1}
			newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
			matchedName := tt.matchedName
			if matchedName == "" {
				matchedName = renameOnlyCandidateFile
			}
			service, sync, candidate := newRenameOnlyService(t, instance, "matchedhash", matchedName, tt.candidateFiles, newHash, tt.sourceFiles)

			req := &CrossSeedRequest{SkipRecheck: true}

			result := service.processCrossSeedCandidate(context.Background(), candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, tt.sourceFiles[0].Name, req, service.releaseCache.Parse(tt.sourceFiles[0].Name), tt.sourceFiles, nil, nil)

			require.False(t, result.Success)
			require.Equal(t, tt.wantStatus, result.Status.String(), "message: %s", result.Message)
			require.Nil(t, sync.addTorrentOpts, "AddTorrent must not be called")
		})
	}
}

type failingRecheckSyncManager struct {
	serviceSync
	recheckErr error
}

func (m *failingRecheckSyncManager) BulkAction(ctx context.Context, instanceID int, hashes []string, action string) error {
	if action == "recheck" && m.recheckErr != nil {
		return m.recheckErr
	}
	return m.serviceSync.BulkAction(ctx, instanceID, hashes, action)
}

func TestProcessCrossSeedCandidate_FailedRecheckIsQueued(t *testing.T) {
	t.Parallel()

	for _, recheckErr := range []error{
		errors.New("synthetic recheck failure"),
		context.DeadlineExceeded,
	} {
		t.Run(recheckErr.Error(), func(t *testing.T) {
			t.Parallel()
			instance := &models.Instance{ID: 1}
			sourceFiles := qbt.TorrentFiles{{Name: renameOnlySourceFile, Size: renameOnlySize}}
			candidateFiles := qbt.TorrentFiles{{Name: renameOnlyCandidateFile, Size: renameOnlySize}}
			newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
			synctest.Test(t, func(t *testing.T) {
				renameSync, source := renameOnlySource("matchedhash", renameOnlyCandidateFile, candidateFiles, newHash, sourceFiles)
				failing := &failingRecheckSyncManager{serviceSync: renameSync, recheckErr: recheckErr}
				service := renameService(t, instance, Parts{Sync: failing})
				candidate := renameCandidate(instance, source)
				stopped := scripted(newHash, qbt.TorrentStateStoppedUp, 1, 0)
				script := startSettleScript(t, service, stopped, stopped)
				service.adder = NewAdder(failing, nil, service.settler, nil, service.ResumeBudgetBytes, service.RunExternalProgram)

				req := &CrossSeedRequest{}
				result := service.processCrossSeedCandidate(t.Context(), candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, renameOnlySourceFile, req, service.releaseCache.Parse(renameOnlySourceFile), sourceFiles, nil, nil)

				require.True(t, result.Success, "message: %s", result.Message)
				require.NotContains(t, result.Message, "manual intervention required")
				actions, _ := script.wait()
				require.Equal(t, []string{"recheck:" + newHash, "recheck:" + newHash, "recheck:" + newHash}, actions)
			})
		})
	}
}

func TestProcessCrossSeedCandidate_FailedRecheckWithSkipAutoResumeIsRecheckedNotResumed(t *testing.T) {
	t.Parallel()
	instance := &models.Instance{ID: 1}
	sourceFiles := qbt.TorrentFiles{{Name: renameOnlySourceFile, Size: renameOnlySize}}
	candidateFiles := qbt.TorrentFiles{{Name: renameOnlyCandidateFile, Size: renameOnlySize}}
	newHash := "feedfacefeedfacefeedfacefeedfacefeedface"
	synctest.Test(t, func(t *testing.T) {
		renameSync, source := renameOnlySource("matchedhash", renameOnlyCandidateFile, candidateFiles, newHash, sourceFiles)
		failing := &failingRecheckSyncManager{serviceSync: renameSync, recheckErr: context.DeadlineExceeded}
		service := renameService(t, instance, Parts{Sync: failing})
		candidate := renameCandidate(instance, source)
		stopped := scripted(newHash, qbt.TorrentStateStoppedUp, 1, 0)
		script := startSettleScript(t, service, stopped, stopped)
		service.adder = NewAdder(failing, nil, service.settler, nil, service.ResumeBudgetBytes, service.RunExternalProgram)

		req := &CrossSeedRequest{SkipAutoResume: true}
		result := service.processCrossSeedCandidate(t.Context(), candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, renameOnlySourceFile, req, service.releaseCache.Parse(renameOnlySourceFile), sourceFiles, nil, nil)

		require.True(t, result.Success, "message: %s", result.Message)
		require.NotContains(t, result.Message, "manual intervention required")
		require.Contains(t, result.Message, "auto-resume skipped per settings")
		actions, _ := script.wait()
		require.Equal(t, []string{"recheck:" + newHash, "recheck:" + newHash, "recheck:" + newHash}, actions)
	})
}
