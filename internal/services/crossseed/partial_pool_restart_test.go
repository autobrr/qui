// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/hardlinktree"
)

const (
	missingMiB        = 3
	restartSourceHash = "1111111111111111111111111111111111111111"
	restartTargetHash = "2222222222222222222222222222222222222222"
)

func (r *partialPoolAuditRig) addUnfinished(t *testing.T, mode string) *models.CrossSeedPartialPoolMember {
	t.Helper()
	reg := partialPoolFilesystemRegistration(r.instance.ID, restartSourceHash, mode, t.TempDir(),
		models.CrossSeedPartialPoolMemberStatusVerifying, models.CrossSeedPartialPoolFileStatusPresent, nil)
	reg.Files[0].MaterializedAtAdd = true
	reg.Files = append(reg.Files, models.CrossSeedPartialPoolMemberFile{
		FileIndex: 1, RelativePath: "Synthetic.Release/second.mkv", SizeBytes: missingMiB << 20,
		WantedAtAdmission: true, Status: models.CrossSeedPartialPoolFileStatusMissing,
	})
	_, member, err := r.store.RegisterPartialPoolMember(t.Context(), reg)
	require.NoError(t, err)
	r.client.torrents = []qbt.Torrent{{
		Hash: member.TorrentKey, SavePath: member.RootPath, State: qbt.TorrentStateStoppedDl,
		Progress: 0.1, AmountLeft: missingMiB << 20,
	}}
	r.client.filesByHash[member.TorrentKey] = qbt.TorrentFiles{
		{Index: 0, Name: reg.Files[0].RelativePath, Size: reg.Files[0].SizeBytes, Priority: 1, Progress: 1},
		{Index: 1, Name: reg.Files[1].RelativePath, Size: reg.Files[1].SizeBytes, Priority: 1},
	}
	return member
}

func (r *partialPoolAuditRig) finish(member *models.CrossSeedPartialPoolMember) {
	torrent := &r.client.torrents[0]
	torrent.State, torrent.Progress, torrent.AmountLeft = qbt.TorrentStateStoppedUp, 1, 0
	files := r.client.filesByHash[member.TorrentKey]
	for i := range files {
		files[i].Progress = 1
	}
}

func (r *partialPoolAuditRig) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	_, err := r.db.ExecContext(t.Context(), query, args...)
	require.NoError(t, err)
}

func (r *partialPoolAuditRig) requireSavedMember(t *testing.T, memberID int64, status, text string) {
	t.Helper()
	var gotStatus, gotText string
	require.NoError(t, r.db.QueryRowContext(t.Context(),
		"SELECT status, last_error FROM cross_seed_partial_pool_members WHERE id = ?", memberID).Scan(&gotStatus, &gotText))
	require.Equal(t, status, gotStatus)
	require.Equal(t, text, gotText)
}

func TestPartialPoolRestartsFromSavedDownloader(t *testing.T) {
	const (
		budgetPause = "partial pool budget pause pending"
		modePause   = "partial pool mode pause pending"
		safetyPause = "partial pool safety pause pending"
	)
	missingFiles := func(r *partialPoolAuditRig, _ *models.CrossSeedPartialPoolMember) {
		r.client.torrents[0].State = qbt.TorrentStateMissingFiles
	}
	for _, test := range []struct {
		name, mode, saved string
		attempts          int
		limitMB           int
		prepare           func(*partialPoolAuditRig, *models.CrossSeedPartialPoolMember)
		wantStatus        string
		wantText          string
		wantActions       []string
	}{
		{name: "limit pause still over the limit", saved: budgetPause, limitMB: 1, wantStatus: "blocked"},
		{name: "limit pause now within the limit", saved: budgetPause, limitMB: 10, wantStatus: "acquiring", wantActions: []string{"resume"}},
		{name: "limit pause on a complete torrent", saved: budgetPause, limitMB: 1, prepare: (*partialPoolAuditRig).finish, wantStatus: "complete", wantActions: []string{"resume"}},
		{name: "safety pause with complete hardlinked files", saved: safetyPause, limitMB: 10, wantStatus: "manual", wantText: "a hardlinked file failed verification"},
		{name: "safety pause with an incomplete hardlinked file", saved: safetyPause, limitMB: 10, wantStatus: "manual", wantText: "a hardlinked file failed verification",
			prepare: func(r *partialPoolAuditRig, member *models.CrossSeedPartialPoolMember) {
				r.client.filesByHash[member.TorrentKey][0].Progress = 0.5
			}},
		{name: "safety pause on a complete torrent", saved: safetyPause, limitMB: 10, prepare: (*partialPoolAuditRig).finish, wantStatus: "complete", wantActions: []string{"resume"}},
		{name: "mode pause with the mode on again", saved: modePause, limitMB: 10, wantStatus: "manual", wantText: "link mode or local filesystem access was disabled"},
		{name: "mode pause with the mode off", saved: modePause, limitMB: 10, wantStatus: "manual", wantText: "link mode or local filesystem access was disabled",
			prepare: func(r *partialPoolAuditRig, _ *models.CrossSeedPartialPoolMember) {
				r.instance.UseHardlinks = false
			}},
		{name: "resume attempts used up", attempts: 3, limitMB: 10, wantStatus: "manual", wantText: "partial pool resume attempts exhausted"},
		{name: "last resume attempt fails", attempts: 2, limitMB: 10, wantStatus: "manual",
			wantText: "partial pool resume attempts exhausted: synthetic resume failure", wantActions: []string{"resume"},
			prepare: func(r *partialPoolAuditRig, _ *models.CrossSeedPartialPoolMember) {
				r.client.bulkActionErr = errors.New("synthetic resume failure")
			}},
		{name: "resume attempts used up with missing files", mode: models.CrossSeedPartialPoolModeReflink, attempts: 3, limitMB: 10,
			prepare: missingFiles, wantStatus: "manual", wantText: "partial pool resume attempts exhausted"},
		{name: "saved text of used up resume attempts", saved: "partial pool resume attempts exhausted: synthetic failure", limitMB: 10, wantStatus: "acquiring", wantActions: []string{"resume"}},
		{name: "unknown message", saved: "synthetic message from an older version", limitMB: 10, wantStatus: "acquiring", wantActions: []string{"resume"}},
		{name: "limit pause in other casing", saved: "Partial pool budget pause pending", limitMB: 1, wantStatus: "acquiring", wantText: budgetPause},
		{name: "safety pause with a trailing space", saved: safetyPause + " ", limitMB: 10, wantStatus: "acquiring", wantActions: []string{"resume"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newPartialPoolAuditRig(t)
			r.limitMB = test.limitMB
			mode := models.CrossSeedPartialPoolModeHardlink
			if test.mode != "" {
				mode = test.mode
			}
			member := r.addUnfinished(t, mode)
			if test.prepare != nil {
				test.prepare(r, member)
			}
			now := member.CreatedAt.Add(time.Hour)
			var attempts any
			if test.attempts > 0 {
				attempts = test.attempts
			}
			r.exec(t, `UPDATE cross_seed_partial_pool_members SET status = 'acquiring', started_by_pool = 1,
				last_error = ?, resume_attempts = ? WHERE id = ?`, test.saved, attempts, member.ID)

			r.audit(t, now, true)

			r.requireSavedMember(t, member.ID, test.wantStatus, test.wantText)
			var want []string
			for _, action := range test.wantActions {
				want = append(want, action+":"+member.TorrentKey)
			}
			require.Equal(t, want, r.client.recordedActions())
		})
	}
}

func TestPartialPoolRestartsFromSavedMessage(t *testing.T) {
	const movedPadded = " qBittorrent save path no longer matches admitted root "
	for _, test := range []struct {
		name, status, saved string
		pausePending        bool
		complete, running   bool
		linked, windowOpen  bool
		wantStatus          string
		wantText            string
		wantActions         []string
	}{
		{name: "manual review with an unknown message", status: "manual", saved: "synthetic message from an older version", complete: true,
			wantStatus: "manual", wantText: "synthetic message from an older version"},
		{name: "manual review with a blank message", status: "manual", saved: "  ", complete: true, pausePending: true, running: true,
			wantStatus: "manual", wantText: "  "},
		{name: "pending review pause with a padded message", status: "manual", saved: movedPadded, complete: true, pausePending: true, running: true,
			wantStatus: "manual", wantText: movedPadded, wantActions: []string{"pause"}},
		{name: "first check with an unknown message", status: "verifying", saved: "synthetic message from an older version",
			wantStatus: "verifying", wantText: "partial pool recheck requested", wantActions: []string{"recheck"}},
		{name: "first check with an empty message", status: "verifying",
			wantStatus: "verifying", wantText: "partial pool recheck requested", wantActions: []string{"recheck"}},
		{name: "first check while new members can join", status: "verifying", saved: "partial pool recheck pending", linked: true, windowOpen: true,
			wantStatus: "verifying", wantText: "partial pool recheck pending"},
		{name: "later check while new members can join", status: "rechecking", saved: "partial pool recheck pending", linked: true, windowOpen: true,
			wantStatus: "rechecking", wantText: "partial pool recheck pending"},
		{name: "later check with an empty message", status: "rechecking", linked: true,
			wantStatus: "rechecking", wantText: "partial pool recheck requested", wantActions: []string{"recheck"}},
		{name: "blocked and now within the limit", status: "blocked", saved: "post-recheck missing bytes exceed the auto-start budget",
			wantStatus: "acquiring", wantActions: []string{"resume"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newPartialPoolAuditRig(t)
			r.limitMB = 10
			member := r.addUnfinished(t, models.CrossSeedPartialPoolModeHardlink)
			if test.complete {
				r.finish(member)
			}
			if test.running {
				r.client.torrents[0].State = qbt.TorrentStateUploading
			}
			r.exec(t, "UPDATE cross_seed_partial_pool_members SET status = ?, last_error = ?, review_pause_pending = ? WHERE id = ?",
				test.status, test.saved, models.BoolToSQLite(test.pausePending), member.ID)
			if test.linked {
				r.exec(t, "UPDATE cross_seed_partial_pool_member_files SET status = 'verifying' WHERE id = ?", member.Files[1].ID)
			}
			now := member.CreatedAt
			if !test.windowOpen {
				now = now.Add(time.Hour)
			}

			r.audit(t, now, true)

			r.requireSavedMember(t, member.ID, test.wantStatus, test.wantText)
			var want []string
			for _, action := range test.wantActions {
				want = append(want, action+":"+member.TorrentKey)
			}
			require.Equal(t, want, r.client.recordedActions())
		})
	}
}

func TestPartialPoolRestartsFromSavedFileReview(t *testing.T) {
	for _, test := range []struct {
		name, saved, wantText string
		wantLinkedFile        string
	}{
		{name: "message", saved: "\tsynthetic file failure \n", wantText: "synthetic file failure", wantLinkedFile: "verifying"},
		{name: "blank message", saved: " \n", wantText: "partial pool file requires manual review", wantLinkedFile: "verifying"},
		{name: "lost link access", saved: " link mode or local filesystem access was disabled ",
			wantText: "link mode or local filesystem access was disabled", wantLinkedFile: "manual"},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newPartialPoolAuditRig(t)
			r.limitMB = 10
			member := r.addUnfinished(t, models.CrossSeedPartialPoolModeHardlink)
			r.exec(t, "UPDATE cross_seed_partial_pool_members SET status = 'waiting', last_error = '' WHERE id = ?", member.ID)
			r.exec(t, "UPDATE cross_seed_partial_pool_member_files SET status = 'manual', last_error = ? WHERE id = ?", test.saved, member.Files[0].ID)
			r.exec(t, "UPDATE cross_seed_partial_pool_member_files SET status = 'verifying' WHERE id = ?", member.Files[1].ID)

			r.audit(t, member.CreatedAt.Add(time.Hour), true)

			r.requireSavedMember(t, member.ID, "manual", test.wantText)
			var linkedStatus, savedText string
			require.NoError(t, r.db.QueryRowContext(t.Context(),
				"SELECT status FROM cross_seed_partial_pool_member_files WHERE id = ?", member.Files[1].ID).Scan(&linkedStatus))
			require.Equal(t, test.wantLinkedFile, linkedStatus)
			require.NoError(t, r.db.QueryRowContext(t.Context(),
				"SELECT last_error FROM cross_seed_partial_pool_member_files WHERE id = ?", member.Files[0].ID).Scan(&savedText))
			require.Equal(t, test.saved, savedText)
			require.Empty(t, r.client.recordedActions())
		})
	}
}

func TestPartialPoolRestartsFromSavedSharingPause(t *testing.T) {
	r := newPartialPoolAuditRig(t)
	r.limitMB = 10
	source := r.add(t, restartSourceHash, models.CrossSeedPartialPoolModeHardlink)
	reg := partialPoolFilesystemRegistration(r.instance.ID, restartTargetHash, models.CrossSeedPartialPoolModeHardlink, t.TempDir(),
		models.CrossSeedPartialPoolMemberStatusWaiting, models.CrossSeedPartialPoolFileStatusMissing, nil)
	pool, target, err := r.store.RegisterPartialPoolMember(t.Context(), reg)
	require.NoError(t, err)
	require.Equal(t, source.PoolID, target.PoolID)
	r.exec(t, "UPDATE cross_seed_partial_pool_members SET last_error = 'partial pool propagation pause pending' WHERE id = ?", target.ID)
	r.client.torrents = append(r.client.torrents, qbt.Torrent{
		Hash: target.TorrentKey, SavePath: target.RootPath, State: qbt.TorrentStateUploading, AmountLeft: reg.Files[0].SizeBytes,
	})
	r.client.filesByHash[target.TorrentKey] = qbt.TorrentFiles{{Index: 0, Name: reg.Files[0].RelativePath, Size: reg.Files[0].SizeBytes, Priority: 1}}

	r.audit(t, target.CreatedAt.Add(time.Hour), true)

	r.requireSavedMember(t, target.ID, "waiting", "partial pool propagation pause pending")
	actions := r.client.recordedActions()
	require.NotEmpty(t, actions)
	for _, action := range actions {
		require.Equal(t, "pause:"+target.TorrentKey, action)
	}
	pool, err = r.store.GetPartialPool(t.Context(), pool.ID)
	require.NoError(t, err)
	require.Equal(t, models.CrossSeedPartialPoolStatusActive, pool.Status)
}

func TestPartialPoolRollsBackHardlinkFromRemovedMember(t *testing.T) {
	for _, test := range []struct {
		name, saved string
		rolledBack  bool
	}{
		{name: "save path changed", saved: "qBittorrent save path no longer matches admitted root", rolledBack: true},
		{name: "file selection changed", saved: "qBittorrent files or priorities no longer match admission", rolledBack: true},
		{name: "torrent gone", saved: "torrent no longer exists in qBittorrent"},
		{name: "other casing", saved: "qbittorrent save path no longer matches admitted root"},
		{name: "trailing space", saved: "qBittorrent save path no longer matches admitted root "},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newPartialPoolAuditRig(t)
			source := r.add(t, restartSourceHash, models.CrossSeedPartialPoolModeHardlink)
			video := source.Files[0]
			sourcePath := filepath.Join(source.RootPath, filepath.FromSlash(video.RelativePath))
			require.NoError(t, os.MkdirAll(filepath.Dir(sourcePath), 0o700))
			require.NoError(t, os.WriteFile(sourcePath, []byte("synthetic payload"), 0o600))
			targetRoot := filepath.Join(source.RootPath, "target")
			_, target, err := r.store.RegisterPartialPoolMember(t.Context(), partialPoolFilesystemRegistration(
				r.instance.ID, restartTargetHash, models.CrossSeedPartialPoolModeHardlink, targetRoot,
				models.CrossSeedPartialPoolMemberStatusRechecking, models.CrossSeedPartialPoolFileStatusVerifying, &video.ID))
			require.NoError(t, err)
			plan, err := hardlinktree.BuildSingleFilePlan(fsops.HostPaths, targetRoot, video.RelativePath, sourcePath)
			require.NoError(t, err)
			created, err := hardlinktree.Create(plan)
			require.NoError(t, err)
			r.exec(t, "UPDATE cross_seed_partial_pool_members SET status = 'removed', last_error = ? WHERE id = ?", test.saved, source.ID)
			r.exec(t, "UPDATE cross_seed_partial_pool_members SET last_error = 'partial pool recheck observed' WHERE id = ?", target.ID)
			r.client.torrents = []qbt.Torrent{{
				Hash: target.TorrentKey, SavePath: targetRoot, State: qbt.TorrentStateStoppedDl, AmountLeft: video.SizeBytes,
			}}
			r.client.filesByHash[target.TorrentKey] = qbt.TorrentFiles{{Index: 0, Name: video.RelativePath, Size: video.SizeBytes, Priority: 1}}
			service := r.coordinator(true)
			service.storePartialPoolCreated(target.Files[0].ID, created)

			service.reconcilePartialPoolsScheduled(t.Context(), target.CreatedAt.Add(time.Hour), partialPoolWake{}, true)

			require.FileExists(t, sourcePath)
			if test.rolledBack {
				require.NoFileExists(t, plan.Files[0].TargetPath)
				r.requireSavedMember(t, target.ID, "rechecking", "partial pool recheck requested")
				require.Equal(t, []string{"recheck:" + target.TorrentKey}, r.client.recordedActions())
				return
			}
			require.FileExists(t, plan.Files[0].TargetPath)
			r.requireSavedMember(t, target.ID, "manual", "propagated hardlink failed verification; target ownership is not provable")
			require.Empty(t, r.client.recordedActions())
		})
	}
}

func TestPartialPoolEmptyFileStartsNoSourceLookup(t *testing.T) {
	store, instances, db := newPartialPoolCoordinatorStore(t, "target", "source")
	instances[0].UseReflinks = true
	client := &scopedPartialPoolSyncManager{}
	r := &partialPoolAuditRig{store: store, instance: instances[0], client: client, db: db, limitMB: 10}
	source := partialPoolFilesystemRegistration(instances[1].ID, "source", models.CrossSeedPartialPoolModeReflink, t.TempDir(),
		models.CrossSeedPartialPoolMemberStatusComplete, models.CrossSeedPartialPoolFileStatusAvailable, nil)
	_, _, err := store.RegisterPartialPoolMember(t.Context(), source)
	require.NoError(t, err)
	reg := partialPoolFilesystemRegistration(r.instance.ID, "target", models.CrossSeedPartialPoolModeReflink, t.TempDir(),
		models.CrossSeedPartialPoolMemberStatusVerifying, models.CrossSeedPartialPoolFileStatusPresent, nil)
	reg.SourceInstanceID, reg.MatchedInstanceID = instances[1].ID, instances[1].ID
	reg.Member.Reason = models.PartialPoolReasonOf(models.PartialPoolReasonRecheckObserved)
	reg.Files[0].MaterializedAtAdd = true
	reg.Files = append(reg.Files, models.CrossSeedPartialPoolMemberFile{
		FileIndex: 1, RelativePath: "Synthetic.Release/empty.txt", WantedAtAdmission: true, Status: models.CrossSeedPartialPoolFileStatusMissing,
	})
	pool, target, err := store.RegisterPartialPoolMember(t.Context(), reg)
	require.NoError(t, err)
	pool, err = store.GetPartialPool(t.Context(), pool.ID)
	require.NoError(t, err)
	require.Len(t, pool.Members, 2)
	snapshot := partialPoolTestSnapshot(target, 8)
	snapshot.torrent.Hash = target.TorrentKey
	snapshot.files[0].Progress, snapshot.files[1].Progress = 0.5, 1
	snapshot.fileByIndex[0], snapshot.fileByIndex[1] = snapshot.files[0], snapshot.files[1]
	client.torrents = []qbt.Torrent{snapshot.torrent}
	client.filesByHash = map[string]qbt.TorrentFiles{target.TorrentKey: snapshot.files}

	requirePartialPoolReconciled(t, r.coordinator(true), target.CreatedAt.Add(time.Hour), pool, map[int64]*partialPoolMemberSnapshot{target.ID: snapshot}, 10<<20)

	r.requireSavedMember(t, target.ID, "acquiring", "")
	require.Equal(t, []string{"resume:" + target.TorrentKey}, client.recordedActions(), "a source instance that cannot be read must not hold back the download")
}
