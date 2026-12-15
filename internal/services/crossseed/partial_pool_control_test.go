// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/logbudget"
)

type partialPoolAuditRig struct {
	store    *models.CrossSeedStore
	instance *models.Instance
	client   *scopedPartialPoolSyncManager
	db       *database.DB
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
	service := &partialPoolCoordinator{
		instanceStore: newOrderedInstanceStore(r.instance), automationStore: r.store, syncManager: r.client,
		settings: func(context.Context) (*models.CrossSeedAutomationSettings, error) {
			return &models.CrossSeedAutomationSettings{PooledPartialCompletionEnabled: enabled}, nil
		},
	}
	service.reconcilePartialPoolsScheduled(t.Context(), now, partialPoolWake{}, true)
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
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newPartialPoolAuditRig(t)
			m := r.add(t, "source", models.CrossSeedPartialPoolModeReflink)
			changed, err := r.store.TransitionPartialPoolMember(t.Context(), m.ID, m.CreatedAt, []string{m.Status},
				models.CrossSeedPartialPoolMemberStatusManual, models.PartialPoolMemberMutation{
					LastError: &test.reason, ReviewPausePending: &test.pending,
				})
			require.NoError(t, err)
			require.True(t, changed)
			r.client.torrents[0].SavePath = t.TempDir()
			now := m.CreatedAt.Add(time.Hour)
			r.audit(t, now, !test.disabled)
			pools, err := r.store.ListPartialPoolsForReconciliation(t.Context())
			require.NoError(t, err)
			if test.protect {
				require.Equal(t, []string{"pause:" + m.TorrentKey}, r.client.recordedActions())
				require.Len(t, pools, 1)
				require.Len(t, pools[0].Members, 1)
				require.Equal(t, test.reason, pools[0].Members[0].LastError)
				require.True(t, pools[0].Members[0].ReviewPausePending)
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
	r.audit(t, now, true)
	pool, err := r.store.GetPartialPool(t.Context(), m.PoolID)
	require.NoError(t, err)
	require.Equal(t, models.CrossSeedPartialPoolMemberStatusComplete, pool.Members[0].Status)
	require.Equal(t, models.CrossSeedPartialPoolStatusActive, pool.Status)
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
			torrent := &r.client.torrents[i]
			if i%2 == 0 {
				torrent.State = qbt.TorrentStateDownloading
				torrent.Progress, torrent.AmountLeft = 0.5, 17
			}
			torrent.SavePath = filepath.Join(m.RootPath, "moved")
			now = m.CreatedAt.Add(time.Hour)
		}
		logbudget.AssertSilent(t, func() { r.audit(t, now, false) })
		lines := logbudget.CountWhere(t, func(line string) bool {
			return strings.Contains(line, "Partial pool torrent actions") || strings.Contains(line, "poolID") && strings.Contains(line, "memberID") &&
				strings.Contains(line, "hash") && strings.Contains(line, "save path no longer matches admitted root")
		}, func() { r.audit(t, now, true) })
		require.Len(t, r.client.recordedActions(), n)
		for _, message := range []string{"Partial pool requested a torrent pause", "Partial pool released a completed torrent"} {
			require.Equal(t, n, lines.Message(message))
			require.Positive(t, lines[logbudget.Line{Level: "info", Message: message}])
		}
		require.Equal(t, 1, lines.Message("Partial pool torrent actions"))
		return lines
	}
	logbudget.AssertFlat(t, count(5), count(50))
}
