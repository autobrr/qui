// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/services/runhistory"
)

type libraryAttemptKey struct{}

type libraryAttempt struct {
	recheck *runhistory.Recheck
}

func (a *libraryAttempt) track(ctx context.Context) context.Context {
	return context.WithValue(ctx, libraryAttemptKey{}, a)
}

func startLibraryRecheck(ctx context.Context) *runhistory.Recheck {
	attempt, ok := ctx.Value(libraryAttemptKey{}).(*libraryAttempt)
	if !ok {
		return nil
	}
	attempt.recheck = new(runhistory.Recheck)
	return attempt.recheck
}

func replacePending(ctx context.Context, pending map[string]*pendingResume, key string, req *pendingResume) {
	if previous := pending[key]; previous != nil && previous != req {
		previous.recheck.Finish(ctx, runhistory.RecheckUnavailable, 0)
	}
	pending[key] = req
}

func (s *Settler) reportRecheck(ctx context.Context, req *pendingResume, torrent qbt.Torrent) {
	if req.recheck == nil {
		return
	}
	req.recheck.Finish(ctx, s.recheckStatus(ctx, req, torrent), torrent.AmountLeft)
	req.recheck = nil
}

func (s *Settler) recheckStatus(ctx context.Context, req *pendingResume, torrent qbt.Torrent) runhistory.RecheckStatus {
	complete := torrent.Progress >= 1 && torrent.AmountLeft <= 0
	if req.resumeConfirmedPolls >= recheckResumeStablePolls {
		if complete && (torrent.State == qbt.TorrentStateUploading || torrent.State == qbt.TorrentStateStalledUp || torrent.State == qbt.TorrentStateForcedUp) {
			return runhistory.Seeding
		}
		return runhistory.Resumed
	}
	if req.monitorOnly && complete {
		return runhistory.AutoResumeDisabled
	}
	if complete || !isPausedOrStopped(torrent.State) {
		return runhistory.RecheckUnavailable
	}
	if req.confirmedMismatch {
		return runhistory.ContentMismatch
	}
	if len(req.linkedPaths) > 0 && req.blockedLinkedFile == "" && torrent.AmountLeft > 0 && ctx.Err() == nil {
		ctx, cancel := context.WithTimeout(ctx, recheckPollInterval)
		defer cancel()
		if check := s.checkLinkedFiles(ctx, req.instanceID, req); check != nil && check.confirmedMismatch {
			return runhistory.ContentMismatch
		}
	}
	if req.gate == GateBudget && req.budgetBytes != nil && torrent.AmountLeft > *req.budgetBytes && !req.forgivenessGranted {
		return runhistory.OverBudget
	}
	return runhistory.Incomplete
}
