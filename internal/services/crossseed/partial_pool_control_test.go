// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/logbudget"
	"github.com/autobrr/qui/pkg/hardlinktree"
)

type partialPoolAuditRig struct {
	store    *models.CrossSeedStore
	instance *models.Instance
	client   *scopedPartialPoolSyncManager
	db       *database.DB
	limitMB  int
}

func newPartialPoolAuditRig(t *testing.T) *partialPoolAuditRig {
	t.Helper()
	store, instances, db := newPartialPoolCoordinatorStore(t, "audit")
	instance := instances[0]
	instance.UseHardlinks = true
	instance.UseReflinks = true
	client := &scopedPartialPoolSyncManager{}
	client.filesByHash = make(map[string]qbt.TorrentFiles)
	return &partialPoolAuditRig{store: store, instance: instance, client: client, db: db}
}

func (r *partialPoolAuditRig) add(t *testing.T, key, mode string) *models.CrossSeedPartialPoolMember {
	t.Helper()
	reg := partialPoolFilesystemRegistration(r.instance.ID, key, mode, t.TempDir(),
		models.CrossSeedPartialPoolMemberStatusComplete, models.CrossSeedPartialPoolFileStatusVerified, nil)
	extra := reg.Files[0]
	extra.FileIndex = 1
	extra.RelativePath = "Synthetic.Release/credits.mkv"
	extra.Status = models.CrossSeedPartialPoolFileStatusAvailable
	reg.Files = append(reg.Files, extra)
	_, member, err := r.store.RegisterPartialPoolMember(t.Context(), reg)
	require.NoError(t, err)
	r.client.torrents = append(r.client.torrents, qbt.Torrent{
		Hash: member.TorrentKey, SavePath: member.RootPath, State: qbt.TorrentStateUploading, Progress: 1,
	})
	for _, file := range member.Files {
		r.client.filesByHash[member.TorrentKey] = append(r.client.filesByHash[member.TorrentKey], qbt.TorrentFile{
			Index: file.FileIndex, Name: file.RelativePath, Size: file.SizeBytes, Priority: 1, Progress: 1,
		})
	}
	return member
}

func (r *partialPoolAuditRig) audit(t *testing.T, now time.Time, enabled bool) {
	t.Helper()
	r.coordinator(enabled).reconcilePartialPoolsScheduled(t.Context(), now, partialPoolWake{}, true)
}

func (r *partialPoolAuditRig) coordinator(enabled bool) *partialPoolCoordinator {
	return &partialPoolCoordinator{
		instanceStore: newOrderedInstanceStore(r.instance), automationStore: r.store, syncManager: r.client,
		settings: func(context.Context) (*models.CrossSeedAutomationSettings, error) {
			return &models.CrossSeedAutomationSettings{PooledPartialCompletionEnabled: enabled, AutoResumeMaxDownloadMB: r.limitMB}, nil
		},
	}
}

func TestPartialPoolChangedSeedPreservesHardlinkRollback(t *testing.T) {
	t.Run("recheck fails on release", func(t *testing.T) {
		testChangedSeedRollback(t, false)
	})
	t.Run("recheck fails after release", func(t *testing.T) {
		testChangedSeedRollback(t, true)
	})
}

func testChangedSeedRollback(t *testing.T, releaseWhileChecking bool) {
	r := newPartialPoolAuditRig(t)
	source := r.add(t, "source", models.CrossSeedPartialPoolModeHardlink)
	video := source.Files[0]
	sourcePath := filepath.Join(source.RootPath, filepath.FromSlash(video.RelativePath))
	require.NoError(t, os.MkdirAll(filepath.Dir(sourcePath), 0o700))
	require.NoError(t, os.WriteFile(sourcePath, []byte("synthetic payload"), 0o600))
	targetRoot := filepath.Join(source.RootPath, "target")
	reg := partialPoolFilesystemRegistration(r.instance.ID, "target", models.CrossSeedPartialPoolModeHardlink, targetRoot,
		models.CrossSeedPartialPoolMemberStatusRechecking, models.CrossSeedPartialPoolFileStatusVerifying, &video.ID)
	reg.Member.Reason = models.PartialPoolReasonOf(models.PartialPoolReasonRecheckRequested)
	_, target, err := r.store.RegisterPartialPoolMember(t.Context(), reg)
	require.NoError(t, err)
	plan, err := hardlinktree.BuildSingleFilePlan(fsops.HostPaths, targetRoot, video.RelativePath, sourcePath)
	require.NoError(t, err)
	created, err := hardlinktree.Create(plan)
	require.NoError(t, err)
	service := r.coordinator(true)
	service.storePartialPoolCreated(target.Files[0].ID, created)
	if releaseWhileChecking {
		r.client.filesByHash[source.TorrentKey][1].Priority = 0
	}
	r.client.torrents = append(r.client.torrents, qbt.Torrent{
		Hash: target.TorrentKey, SavePath: targetRoot, State: qbt.TorrentStateCheckingDl, AmountLeft: video.SizeBytes,
	})
	r.client.filesByHash[target.TorrentKey] = qbt.TorrentFiles{{Index: 0, Name: video.RelativePath, Size: video.SizeBytes, Priority: 1}}
	now := target.CreatedAt.Add(partialPoolAdmissionHold)
	service.reconcilePartialPoolsScheduled(t.Context(), now, partialPoolWake{}, true)
	require.FileExists(t, plan.Files[0].TargetPath)
	require.Empty(t, r.client.recordedActions())
	pool, err := r.store.GetPartialPool(t.Context(), source.PoolID)
	require.NoError(t, err)
	if releaseWhileChecking {
		require.Nil(t, partialPoolMemberByTorrentKey(pool, source.TorrentKey))
		r.client.torrents[0].State = qbt.TorrentStateDownloading
		r.client.torrents[0].AmountLeft = video.SizeBytes
	} else {
		require.NotNil(t, partialPoolMemberByTorrentKey(pool, source.TorrentKey))
		r.client.filesByHash[source.TorrentKey][1].Priority = 0
	}

	r.client.torrents[1].State = qbt.TorrentStateStoppedDl
	service.reconcilePartialPoolsScheduled(t.Context(), now.Add(partialPoolActiveRecoveryInterval), partialPoolWake{}, true)
	pool, err = r.store.GetPartialPool(t.Context(), source.PoolID)
	require.NoError(t, err)
	require.Nil(t, partialPoolMemberByTorrentKey(pool, source.TorrentKey))
	target = partialPoolMemberByTorrentKey(pool, target.TorrentKey)
	require.NotNil(t, target)
	require.Equal(t, models.CrossSeedPartialPoolFileStatusMissing, target.Files[0].Status)
	require.Nil(t, target.Files[0].SourceFileID)
	require.NoFileExists(t, plan.Files[0].TargetPath)
	require.FileExists(t, sourcePath)
	require.Equal(t, []string{"recheck:" + target.TorrentKey}, r.client.recordedActions())
}

func TestPartialPoolReleasesOnlyTheChangedSeed(t *testing.T) {
	for _, test := range []struct {
		name           string
		state          qbt.TorrentState
		changePriority bool
	}{
		{name: "moved", state: qbt.TorrentStateUploading},
		{name: "file deselected", state: qbt.TorrentStateStalledUp, changePriority: true},
		{name: "user stopped", state: qbt.TorrentStateStoppedUp},
		{name: "move in progress", state: qbt.TorrentStateMoving},
		{name: "checking", state: qbt.TorrentStateCheckingUp},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newPartialPoolAuditRig(t)
			member := r.add(t, "source", models.CrossSeedPartialPoolModeHardlink)
			peer := r.add(t, "peer", models.CrossSeedPartialPoolModeReflink)
			require.Equal(t, member.PoolID, peer.PoolID)
			now := peer.CreatedAt.AddDate(0, 0, 90)
			r.audit(t, now, true)
			pool, err := r.store.GetPartialPool(t.Context(), member.PoolID)
			require.NoError(t, err)
			require.Len(t, pool.Members, 2)
			require.Equal(t, models.CrossSeedPartialPoolStatusDormant, pool.Status)

			torrent := &r.client.torrents[0]
			torrent.State = test.state
			if test.changePriority {
				r.client.filesByHash[member.TorrentKey][1].Priority = 0
				r.client.filesByHash[member.TorrentKey][1].Progress = 0.25
			} else {
				torrent.SavePath = filepath.Join(member.RootPath, "moved")
			}
			r.audit(t, now.Add(partialPoolSettledAuditInterval), true)
			pool, err = r.store.GetPartialPool(t.Context(), member.PoolID)
			require.NoError(t, err)
			if test.state == qbt.TorrentStateMoving || test.state == qbt.TorrentStateCheckingUp {
				require.Equal(t, models.CrossSeedPartialPoolMemberStatusComplete, partialPoolMemberByTorrentKey(pool, member.TorrentKey).Status)
				require.Equal(t, models.CrossSeedPartialPoolStatusActive, pool.Status)
			} else {
				require.Len(t, pool.Members, 1)
			}
			torrent.State = qbt.TorrentStateForcedUp
			r.audit(t, now.Add(2*partialPoolSettledAuditInterval), true)
			torrent.State, torrent.Progress, torrent.AmountLeft = qbt.TorrentStateDownloading, 0.1, 15
			r.audit(t, now.Add(3*partialPoolSettledAuditInterval), true)
			require.Empty(t, r.client.recordedActions(), "reviewPartialPoolMember must let the seed go before a later download reuses its hash")
			pool, err = r.store.GetPartialPool(t.Context(), member.PoolID)
			require.NoError(t, err)
			require.Len(t, pool.Members, 1)
			require.Equal(t, peer.ID, pool.Members[0].ID)
			require.Equal(t, models.CrossSeedPartialPoolMemberStatusComplete, pool.Members[0].Status)
			require.Equal(t, models.CrossSeedPartialPoolStatusDormant, pool.Status)
		})
	}
}

func TestPartialPoolRestartsWithReview(t *testing.T) {
	for _, test := range []struct {
		name, reason               string
		pending, disabled, protect bool
	}{
		{name: "resumed after the old stop", reason: "qBittorrent save path no longer matches admitted root"},
		{name: "old stop pending", reason: "qBittorrent files or priorities no longer match admission", pending: true},
		{name: "pooling switched off", reason: "qBittorrent save path no longer matches admitted root", pending: true, disabled: true},
		{name: "unrelated safety stop", reason: "propagation target could not be paused: synthetic pause failure", pending: true, protect: true},
		{name: "resumed after losing local access", reason: "link mode or local filesystem access was disabled", protect: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newPartialPoolAuditRig(t)
			m := r.add(t, "source", models.CrossSeedPartialPoolModeReflink)
			changed, err := r.store.TransitionPartialPoolMember(t.Context(), m.ID, m.CreatedAt, []string{m.Status},
				models.CrossSeedPartialPoolMemberStatusManual, models.PartialPoolMemberMutation{
					Reason: new(models.PartialPoolReasonFromText(test.reason)), ReviewPausePending: &test.pending,
				})
			require.NoError(t, err)
			require.True(t, changed)
			r.client.torrents[0].SavePath = t.TempDir()
			savedAt := m.CreatedAt.Add(time.Hour).Truncate(time.Second)
			_, err = r.db.ExecContext(t.Context(), "UPDATE cross_seed_partial_pool_members SET updated_at = ? WHERE id = ?", savedAt, m.ID)
			require.NoError(t, err)
			r.audit(t, savedAt.Add(time.Hour), !test.disabled)
			pools, err := r.store.ListPartialPoolsForReconciliation(t.Context())
			require.NoError(t, err)
			if test.protect {
				require.Equal(t, []string{"pause:" + m.TorrentKey}, r.client.recordedActions())
				require.Len(t, pools, 1)
				require.Len(t, pools[0].Members, 1)
				require.Equal(t, models.PartialPoolReasonFromText(test.reason), pools[0].Members[0].Reason)
				require.True(t, pools[0].Members[0].ReviewPausePending)
				if test.pending {
					require.True(t, pools[0].Members[0].UpdatedAt.Equal(savedAt), "retrying an unchanged pause must not rewrite the saved review")
				}
				return
			}
			require.Empty(t, r.client.recordedActions())
			require.Empty(t, pools, "removing the last member retires its pool")
		})
	}
}

func TestPartialPoolRetriesReleaseWithoutPausing(t *testing.T) {
	r := newPartialPoolAuditRig(t)
	m := r.add(t, "source", models.CrossSeedPartialPoolModeHardlink)
	r.client.torrents[0].SavePath = t.TempDir()
	_, err := r.db.ExecContext(t.Context(), `
		CREATE TRIGGER fail_release BEFORE UPDATE OF status ON cross_seed_partial_pool_members
		WHEN NEW.status = 'removed' BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END`)
	require.NoError(t, err)
	now := m.CreatedAt.Add(time.Hour)
	lines := logbudget.CountWhere(t, func(line string) bool {
		if strings.Contains(line, "Partial pool torrent actions") {
			return strings.Contains(line, `"pauseRequests":0`) && strings.Contains(line, `"releaseAttempts":1`) && strings.Contains(line, `"failures":1`)
		}
		return strings.Contains(line, `"failed":true`)
	}, func() { r.audit(t, now, true) })
	require.Equal(t, 1, lines.Message("Partial pool could not release a completed torrent"))
	require.Equal(t, 1, lines.Message("Partial pool torrent actions"))
	pool, err := r.store.GetPartialPool(t.Context(), m.PoolID)
	require.NoError(t, err)
	require.Equal(t, models.CrossSeedPartialPoolMemberStatusComplete, pool.Members[0].Status)
	require.Equal(t, models.CrossSeedPartialPoolStatusActive, pool.Status)

	missing := map[int]partialPoolTorrentInventory{r.instance.ID: newPartialPoolTorrentInventory(nil, true)}
	lines = logbudget.Count(t, func() {
		observed := r.coordinator(true).observePartialPoolMembers(t.Context(), now, pool, missing, partialPoolAllLocal(pool))
		require.Empty(t, observed)
	})
	require.Equal(t, 1, lines.Message("Failed to mark partial pool member removed"))
	require.Equal(t, models.CrossSeedPartialPoolMemberStatusComplete, pool.Members[0].Status)

	_, err = r.db.ExecContext(t.Context(), "DROP TRIGGER fail_release")
	require.NoError(t, err)
	r.audit(t, now.Add(partialPoolActiveRecoveryInterval), true)
	require.Empty(t, r.client.recordedActions())
	pools, err := r.store.ListPartialPoolsForReconciliation(t.Context())
	require.NoError(t, err)
	require.Empty(t, pools)
}

func TestPartialPoolPauseLogBudget(t *testing.T) {
	count := func(n int) logbudget.Lines {
		r := newPartialPoolAuditRig(t)
		var now time.Time
		for i := range 2 * n {
			m := r.add(t, fmt.Sprintf("member-%d", i), models.CrossSeedPartialPoolModeReflink)
			now = m.CreatedAt.Add(time.Hour)
		}
		logbudget.AssertSilent(t, func() { r.audit(t, now, true) }, "Partial pool torrent actions")
		for i := range r.client.torrents {
			torrent := &r.client.torrents[i]
			if i%2 == 0 {
				torrent.State = qbt.TorrentStateDownloading
				torrent.Progress, torrent.AmountLeft = 0.5, 17
			}
			torrent.SavePath = filepath.Join(torrent.SavePath, "moved")
		}
		logbudget.AssertSilent(t, func() { r.audit(t, now, false) })
		lines := logbudget.CountWhere(t, func(line string) bool {
			return strings.Contains(line, "Partial pool torrent actions") || strings.Contains(line, "poolID") && strings.Contains(line, "memberID") &&
				strings.Contains(line, "hash") && strings.Contains(line, "save path no longer matches admitted root")
		}, func() { r.audit(t, now, true) })
		require.Len(t, r.client.recordedActions(), n)
		for _, message := range []string{"Partial pool requested a torrent pause", "Partial pool released a completed torrent"} {
			require.Equal(t, n, lines.Message(message))
			require.Equal(t, 3, lines[logbudget.Line{Level: "info", Message: message}])
		}
		require.Equal(t, 1, lines.Message("Partial pool torrent actions"))
		return lines
	}
	logbudget.AssertFlat(t, count(5), count(50))
}

func TestPartialPoolFreshWantedFilesOverrideCompletedTorrent(t *testing.T) {
	for _, test := range []struct {
		name                     string
		moved, pending, disabled bool
	}{
		{name: "changed selection"},
		{name: "also moved", moved: true},
		{name: "saved review", pending: true},
		{name: "saved review with pooling off", pending: true, disabled: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newPartialPoolAuditRig(t)
			reg := partialPoolFilesystemRegistration(r.instance.ID, "source", models.CrossSeedPartialPoolModeHardlink, t.TempDir(),
				models.CrossSeedPartialPoolMemberStatusComplete, models.CrossSeedPartialPoolFileStatusVerified, nil)
			reg.Files = append(reg.Files, models.CrossSeedPartialPoolMemberFile{FileIndex: 1, RelativePath: "Synthetic.Release/credits.mkv", SizeBytes: 42})
			if test.pending {
				reg.Member.Status = models.CrossSeedPartialPoolMemberStatusManual
				reg.Member.Reason = models.PartialPoolReasonOf(models.PartialPoolReasonFileSelectionChanged)
				reg.Member.ReviewPausePending = true
			}
			_, member, err := r.store.RegisterPartialPoolMember(t.Context(), reg)
			require.NoError(t, err)
			torrent := qbt.Torrent{Hash: member.TorrentKey, SavePath: member.RootPath, State: qbt.TorrentStateStalledUp, Progress: 1}
			if test.moved {
				torrent.SavePath = t.TempDir()
			}
			r.client.torrents = []qbt.Torrent{torrent}
			now := member.CreatedAt.Add(time.Hour)
			r.audit(t, now, !test.disabled)
			require.Empty(t, r.client.recordedActions())
			pool, err := r.store.GetPartialPool(t.Context(), member.PoolID)
			require.NoError(t, err)
			require.Equal(t, models.CrossSeedPartialPoolStatusActive, pool.Status, "retry while the fresh file list is unavailable")

			r.client.filesByHash[member.TorrentKey] = qbt.TorrentFiles{
				{Index: 0, Name: reg.Files[0].RelativePath, Size: reg.Files[0].SizeBytes, Priority: 1, Progress: 1},
				{Index: 1, Name: reg.Files[1].RelativePath, Size: reg.Files[1].SizeBytes, Priority: 1, Progress: 0.25},
			}
			r.audit(t, now.Add(partialPoolActiveRecoveryInterval), !test.disabled)
			require.Equal(t, []string{"pause:" + member.TorrentKey}, r.client.recordedActions())
			pool, err = r.store.GetPartialPool(t.Context(), member.PoolID)
			require.NoError(t, err)
			require.Len(t, pool.Members, 1)
			require.Equal(t, models.CrossSeedPartialPoolMemberStatusManual, pool.Members[0].Status)
			require.True(t, pool.Members[0].ReviewPausePending)
		})
	}
}
