// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/services/runhistory"
)

type recheckReportingKey struct{}

func withRecheckReporting(ctx context.Context) context.Context {
	return context.WithValue(ctx, recheckReportingKey{}, true)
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
	status, estimate := s.recheckStatus(ctx, req, torrent)
	req.recheck.FinishWithEstimate(ctx, status, torrent.AmountLeft, estimate)
	req.recheck = nil
	req.recovery = nil
}

func (s *Settler) recheckStatus(ctx context.Context, req *pendingResume, torrent qbt.Torrent) (runhistory.RecheckStatus, *runhistory.RecoveryEstimate) {
	complete := torrent.Progress >= 1 && torrent.AmountLeft <= 0
	if req.resumeConfirmedPolls >= recheckResumeStablePolls {
		if complete && (torrent.State == qbt.TorrentStateUploading || torrent.State == qbt.TorrentStateStalledUp || torrent.State == qbt.TorrentStateForcedUp) {
			return runhistory.Seeding, nil
		}
		return runhistory.Resumed, nil
	}
	if req.monitorOnly && complete {
		return runhistory.AutoResumeDisabled, nil
	}
	if complete || !isPausedOrStopped(torrent.State) {
		return runhistory.RecheckUnavailable, nil
	}
	check := req.linkedFileCheck
	if len(req.linkedPaths) > 0 && req.blockedLinkedFile == "" && torrent.AmountLeft > 0 && ctx.Err() == nil {
		ctx, cancel := context.WithTimeout(ctx, recheckPollInterval)
		defer cancel()
		if fresh := s.checkLinkedFiles(ctx, req.instanceID, req); fresh != nil {
			check = *fresh
		}
	}
	estimate := check.estimate
	if estimate != nil && (torrent.AmountLeft <= 0 || torrent.AmountLeft > estimate.CopyBytes+estimate.PendingBytes) {
		estimate = nil
	}
	if check.confirmedMismatch {
		return runhistory.ContentMismatch, estimate
	}
	if req.gate == GateBudget && req.budgetBytes != nil && torrent.AmountLeft > *req.budgetBytes && !req.forgivenessGranted {
		return runhistory.OverBudget, estimate
	}
	return runhistory.Incomplete, estimate
}
