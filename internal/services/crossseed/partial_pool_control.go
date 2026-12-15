// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/infohash"
)

type partialPoolReviewReason string

const (
	partialPoolRootChanged  partialPoolReviewReason = "qBittorrent save path no longer matches admitted root"
	partialPoolFilesChanged partialPoolReviewReason = "qBittorrent files or priorities no longer match admission"
)

type partialPoolReviewAction uint8

const (
	stopForReview partialPoolReviewAction = iota
	waitForStableState
	releaseSeed
)

func (reason partialPoolReviewReason) admissionChanged() bool {
	return reason == partialPoolRootChanged || reason == partialPoolFilesChanged
}

func (reason partialPoolReviewReason) action(member *models.CrossSeedPartialPoolMember, torrent qbt.Torrent) partialPoolReviewAction {
	if !reason.admissionChanged() {
		return stopForReview
	}
	if member.Status != models.CrossSeedPartialPoolMemberStatusComplete && member.Status != models.CrossSeedPartialPoolMemberStatusManual {
		return stopForReview
	}
	if partialPoolMemberHasVerificationWork(member) || partialPoolRecoveryPending(member) {
		return stopForReview
	}
	if partialPoolCheckingOrMoving(torrent.State) {
		return waitForStableState
	}
	if partialPoolTorrentComplete(torrent) && slices.Contains([]qbt.TorrentState{
		qbt.TorrentStateUploading, qbt.TorrentStateStalledUp, qbt.TorrentStateForcedUp,
		qbt.TorrentStateQueuedUp, qbt.TorrentStatePausedUp, qbt.TorrentStateStoppedUp,
	}, torrent.State) {
		return releaseSeed
	}
	return stopForReview
}

func (s *partialPoolCoordinator) reconcilePartialPoolReviewPauses(ctx context.Context, pool *models.CrossSeedPartialPool, snapshots map[int64]*partialPoolMemberSnapshot) bool {
	pending := false
	for _, member := range pool.Members {
		if member.Status != models.CrossSeedPartialPoolMemberStatusManual || !member.ReviewPausePending || strings.TrimSpace(member.LastError) == "" {
			continue
		}
		snapshot := snapshots[member.ID]
		if snapshot == nil {
			pending = true
			continue
		}
		s.reviewPartialPoolMember(ctx, member, snapshot, partialPoolReviewReason(member.LastError))
		pending = pending || snapshot.stateRetryPending
	}
	return pending
}

func (s *partialPoolCoordinator) reviewPartialPoolMember(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot, reason partialPoolReviewReason) {
	snapshot.reviewPauseHandled = true
	if ctx.Err() != nil {
		snapshot.stateRetryPending = true
		return
	}
	if member.Status == models.CrossSeedPartialPoolMemberStatusManual && member.LastError != "" {
		reason = partialPoolReviewReason(member.LastError)
	}
	detail := string(reason)
	switch reason.action(member, snapshot.torrent) {
	case waitForStableState:
		snapshot.stateRetryPending = true
	case releaseSeed:
		err := s.removePartialPoolMember(ctx, member, detail)
		snapshot.stateRetryPending = err != nil
		snapshot.activity.record(member, partialPoolRelease, detail, err)
	case stopForReview:
		state := snapshot.torrent.State
		pending := !isPausedOrStopped(state) && state != qbt.TorrentStateError && state != qbt.TorrentStateMissingFiles
		if pending {
			_ = s.pausePoolMember(ctx, member, snapshot, detail)
		}
		snapshot.stateRetryPending = pending
		if member.Status == models.CrossSeedPartialPoolMemberStatusManual && member.LastError == detail && member.ReviewPausePending == pending {
			return
		}
		if !s.markPartialPoolMemberManualWithPause(ctx, member, detail, pending) {
			snapshot.stateRetryPending = true
		}
	}
}

func (s *partialPoolCoordinator) pausePoolTarget(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) error {
	if err := s.syncManager.AwaitAdded(ctx, member.InstanceID, infohash.ParseAll(partialPoolMemberHashes(member))); err != nil {
		return err
	}
	return s.pausePoolMember(ctx, member, snapshot, "preparing to share files with this torrent")
}

func (s *partialPoolCoordinator) pausePoolMember(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot, reason string) error {
	err := s.syncManager.BulkAction(ctx, member.InstanceID, partialPoolMemberHashes(member), "pause")
	snapshot.activity.record(member, partialPoolPause, reason, err)
	return err
}

func (s *partialPoolCoordinator) resumeAddedPoolMember(ctx context.Context, member *models.CrossSeedPartialPoolMember) error {
	hashes := partialPoolMemberHashes(member)
	if err := s.syncManager.AwaitAdded(ctx, member.InstanceID, infohash.ParseAll(hashes)); err != nil {
		return err
	}
	return s.syncManager.BulkAction(ctx, member.InstanceID, hashes, "resume")
}

func (s *partialPoolCoordinator) recheckFailedPoolMember(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) error {
	_ = s.pausePoolMember(ctx, member, snapshot, "torrent error before recheck")
	return s.syncManager.BulkAction(ctx, member.InstanceID, partialPoolMemberHashes(member), "recheck")
}

type partialPoolActivity struct {
	pauses, releases, failures int
}

const (
	partialPoolPause   = "Partial pool requested a torrent pause"
	partialPoolRelease = "Partial pool released a completed torrent"
)

func (a *partialPoolActivity) record(member *models.CrossSeedPartialPoolMember, action, reason string, err error) {
	level := zerolog.TraceLevel
	if a != nil {
		var count int
		if action == partialPoolPause {
			a.pauses++
			count = a.pauses
		} else {
			a.releases++
			count = a.releases
		}
		if err != nil {
			a.failures++
		}
		if count <= 3 {
			level = zerolog.InfoLevel
		}
	}
	if action == partialPoolRelease && err != nil {
		action = "Partial pool could not release a completed torrent"
	}
	reason, _, _ = strings.Cut(reason, ": ")
	log.WithLevel(level).Int64("poolID", member.PoolID).Int64("memberID", member.ID).
		Int("instanceID", member.InstanceID).Str("hash", member.TorrentKey).
		Str("reason", reason).Bool("failed", err != nil).Msg(action)
}

func (a *partialPoolActivity) summary() {
	if a.pauses+a.releases > 0 {
		log.Debug().Int("pauseRequests", a.pauses).Int("releaseAttempts", a.releases).
			Int("failures", a.failures).Msg("Partial pool torrent actions")
	}
}
