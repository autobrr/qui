// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/stringutils"
)

const (
	settleTimeout                 = 60 * time.Minute
	recheckPollInterval           = 3 * time.Second
	recheckResumeStablePolls      = 2
	maxMissingFilesResumeAttempts = 3
	recheckFastCompleteMinElapsed = 30 * time.Second
)

type settleSync interface {
	GetTorrentRefs(ctx context.Context, instanceID int, filter qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error)
	BulkAction(ctx context.Context, instanceID int, hashes []string, action string) error
	RecheckAdded(ctx context.Context, instanceID int, hashes []infohash.Hash) error
	GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error)
	GetTorrentPieceStates(ctx context.Context, instanceID int, hash string) ([]qbt.PieceState, error)
}

var _ settleSync = (*qbittorrent.SyncManager)(nil)

type Settler struct {
	sync  settleSync
	runs  seasonPackRunCreator
	queue chan *pendingResume
}

func NewSettler(sync settleSync, runs seasonPackRunCreator) *Settler {
	return &Settler{
		sync:  sync,
		runs:  runs,
		queue: make(chan *pendingResume, 100),
	}
}

func (s *Settler) Start(ctx context.Context) {
	go s.run(ctx)
}

type SettleGate int

const (
	GateBudget SettleGate = iota
	GateThreshold
	GateVerify
	GateMonitor
	GateAfterRecheck
	GateComplete
)

func (g SettleGate) String() string {
	switch g {
	case GateThreshold:
		return "threshold"
	case GateVerify:
		return "verify"
	case GateMonitor:
		return "monitor"
	case GateAfterRecheck:
		return "after_recheck"
	case GateComplete:
		return "complete"
	default:
		return "budget"
	}
}

type AddedTorrent struct {
	InstanceID          int
	Hashes              []infohash.Hash
	LinkedPaths         map[string]struct{}
	Gate                SettleGate
	Verify              bool
	Budget              int64
	Threshold           float64
	SkipAutoResume      bool
	RecoverMissingFiles bool
	SeasonPackRun       *models.SeasonPackRun
}

type SettleOutcome struct {
	recheck       *runhistory.Recheck
	Skipped       bool
	QueueFull     bool
	RecheckFailed bool
}

func (o SettleOutcome) StatusSuffix() string {
	var suffix string
	switch {
	case o.QueueFull && o.Skipped && o.RecheckFailed:
		suffix = " - recheck failed and monitor queue full, manual intervention required"
	case o.QueueFull && o.Skipped:
		suffix = " - verification monitor queue full, manual review required"
	case o.QueueFull && o.RecheckFailed:
		suffix = " - recheck failed and auto-resume queue full, manual intervention required"
	case o.QueueFull:
		suffix = " - auto-resume queue full, manual resume required"
	}
	if o.Skipped {
		suffix += " - auto-resume skipped per settings"
	}
	return suffix
}

func (s *Settler) Settle(ctx context.Context, added AddedTorrent) SettleOutcome {
	recheckErr := s.sync.RecheckAdded(ctx, added.InstanceID, added.Hashes)
	out := SettleOutcome{Skipped: added.SkipAutoResume, RecheckFailed: recheckErr != nil}
	if recheckErr != nil {
		log.Warn().
			Err(recheckErr).
			Int("instanceID", added.InstanceID).
			Strs("hashes", hashStrings(added.Hashes)).
			Bool("skipAutoResume", added.SkipAutoResume).
			Msg("Failed to trigger recheck after add")
	}

	if ctx.Value(recheckReportingKey{}) != nil {
		out.recheck = new(runhistory.Recheck)
	}
	req := added.pendingResume(out.RecheckFailed)
	if added.SkipAutoResume && added.Gate != GateMonitor {
		if !out.RecheckFailed {
			log.Debug().
				Int("instanceID", added.InstanceID).
				Stringer("hash", req.hash).
				Stringer("gate", req.gate).
				Msg("Skipping auto-resume per user settings (recheck triggered)")
			out.recheck.Finish(ctx, runhistory.AutoResumeDisabled, 0)
			return out
		}
		req = &pendingResume{
			instanceID:     added.InstanceID,
			hash:           req.hash,
			gate:           GateMonitor,
			monitorOnly:    true,
			budgetBytes:    new(int64),
			recheckPending: true,
		}
	}
	req.recheck = out.recheck
	out.QueueFull = !s.enqueue(req)
	if out.QueueFull {
		out.recheck.Finish(ctx, runhistory.RecheckUnavailable, 0)
	}
	return out
}

func (added AddedTorrent) pendingResume(recheckFailed bool) *pendingResume {
	req := &pendingResume{
		instanceID:           added.InstanceID,
		hash:                 added.Hashes[0],
		gate:                 added.Gate,
		recheckPending:       recheckFailed,
		verificationRequired: added.Verify,
		linkedPaths:          added.LinkedPaths,
		blockedRun:           added.SeasonPackRun,
	}
	switch added.Gate {
	case GateBudget:
		req.budgetBytes = new(added.Budget)
		req.recoverMissingFilesWithResume = added.RecoverMissingFiles
	case GateThreshold:
		req.threshold = added.Threshold
	case GateVerify:
		req.budgetBytes = new(int64)
		req.verificationRequired = true
	case GateMonitor:
		req.budgetBytes = new(int64)
		req.monitorOnly = true
		req.verificationRequired = true
	case GateAfterRecheck:
		req.afterRecheck = true
	case GateComplete:
		req.budgetBytes = new(int64)
	}
	return req
}

func (s *Settler) enqueue(req *pendingResume) bool {
	req.addedAt = time.Now()
	logged := log.With().
		Int("instanceID", req.instanceID).
		Stringer("hash", req.hash).
		Stringer("gate", req.gate).
		Logger()
	budget := pendingResumeBudgetForLog(req)
	threshold, recoverMissingFiles := req.threshold, req.recoverMissingFilesWithResume
	select {
	case s.queue <- req:
		logged.Debug().
			Float64("threshold", threshold).
			Int64("budgetBytes", budget).
			Bool("recoverMissingFilesWithResume", recoverMissingFiles).
			Msg("Added torrent to recheck resume queue")
		return true
	default:
		logged.Warn().Msg("Recheck resume channel full, skipping queue")
		return false
	}
}

type pendingResume struct {
	recheck                       *runhistory.Recheck
	instanceID                    int
	hash                          infohash.Hash
	gate                          SettleGate
	monitorOnly                   bool
	recheckPending                bool
	verificationRequired          bool
	afterRecheck                  bool
	threshold                     float64
	budgetBytes                   *int64
	forgivenessGranted            bool
	forgivenessEvalFailed         bool
	addedAt                       time.Time
	recoverMissingFilesWithResume bool
	missingFilesResumeAttempts    int
	missingFilesResumeSucceeded   bool
	resumeAttempts                int
	awaitingResumeConfirmation    bool
	sawChecking                   bool
	recheckInterrupted            bool
	readyPolls                    int
	resumeConfirmedPolls          int
	linkedPaths                   map[string]struct{}
	linkedFileCheck
	blockedRun *models.SeasonPackRun
}

func (req *pendingResume) leftPausedMsg(fallback string) string {
	if req.blockedLinkedFile == "" {
		return fallback
	}
	return fmt.Sprintf("Linked file %s does not match the torrent, left paused to protect the source", req.blockedLinkedFile)
}

func recheckResumeKey(instanceID int, hash infohash.Hash) string {
	return fmt.Sprintf("%d:%s", instanceID, hash)
}

func pendingResumeBudgetForLog(req *pendingResume) int64 {
	if req.budgetBytes == nil {
		return -1
	}
	return *req.budgetBytes
}

func (s *Settler) pendingResumeSatisfied(ctx context.Context, instanceID int, req *pendingResume, torrent qbt.Torrent) bool {
	req.forgivenessEvalFailed = false
	req.linkedFileCheck = linkedFileCheck{}
	if !s.thresholdOrBudgetSatisfied(ctx, instanceID, req, torrent) {
		return false
	}
	if req.linkedPaths == nil || torrent.AmountLeft <= 0 {
		return true
	}
	check := s.checkLinkedFiles(ctx, instanceID, req)
	if check == nil {
		req.forgivenessEvalFailed = true
		return false
	}
	req.linkedFileCheck = *check
	return req.blockedLinkedFile == ""
}

type linkedFileCheck struct {
	blockedLinkedFile  string
	blockedLinkedBytes int64
	confirmedMismatch  bool
}

func (s *Settler) checkLinkedFiles(ctx context.Context, instanceID int, req *pendingResume) *linkedFileCheck {
	ctx, cancel := context.WithTimeout(ctx, recheckAPITimeout)
	defer cancel()

	filesByHash, err := s.sync.GetTorrentFilesBatch(ctx, instanceID, []string{req.hash.String()}, qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh()})
	files := filesByHash[req.hash.String()]
	if err != nil || len(files) == 0 {
		log.Debug().Err(err).Int("instanceID", instanceID).Stringer("hash", req.hash).
			Msg("Linked-file check could not read the file list")
		return nil
	}
	pieces, err := s.sync.GetTorrentPieceStates(ctx, instanceID, req.hash.String())
	if err != nil || len(pieces) == 0 {
		log.Debug().Err(err).Int("instanceID", instanceID).Stringer("hash", req.hash).
			Msg("Linked-file check could not read the piece states")
		return nil
	}

	return mismatchedLinkedFile(files, pieces, req.linkedPaths)
}

func mismatchedLinkedFile(files qbt.TorrentFiles, pieces []qbt.PieceState, linked map[string]struct{}) *linkedFileCheck {
	shared := make([]bool, len(pieces))
	rangesKnown := true
	for _, file := range files {
		if _, ok := linked[file.Name]; ok || file.Size <= 0 {
			continue
		}
		if !validPieceRange(file.PieceRange, len(pieces)) {
			rangesKnown = false
		}
		if len(file.PieceRange) < 2 {
			continue
		}
		for _, p := range file.PieceRange[:2] {
			if p >= 0 && p < len(shared) {
				shared[p] = true
			}
		}
	}
	for _, file := range files {
		if _, ok := linked[file.Name]; !ok || file.Progress >= 1 {
			continue
		}
		missing := int64((1 - float64(file.Progress)) * float64(file.Size))
		if !validPieceRange(file.PieceRange, len(pieces)) {
			return &linkedFileCheck{blockedLinkedFile: file.Name, blockedLinkedBytes: missing}
		}
		for p := file.PieceRange[0]; p <= file.PieceRange[1]; p++ {
			if pieces[p] != qbt.PieceStateAlreadyDownloaded && !shared[p] {
				return &linkedFileCheck{
					blockedLinkedFile: file.Name, blockedLinkedBytes: missing,
					confirmedMismatch: rangesKnown && file.Size > 0 && pieces[p] == qbt.PieceStateNotDownloadYet,
				}
			}
		}
	}
	return &linkedFileCheck{}
}

func validPieceRange(bounds []int, pieces int) bool {
	return len(bounds) >= 2 && bounds[0] >= 0 && bounds[0] <= bounds[1] && bounds[1] < pieces
}

func (s *Settler) thresholdOrBudgetSatisfied(ctx context.Context, instanceID int, req *pendingResume, torrent qbt.Torrent) bool {
	if req.afterRecheck {
		return req.sawChecking || torrent.Completed > 0
	}
	if req.budgetBytes == nil {
		return torrent.Progress >= req.threshold
	}

	budget := *req.budgetBytes
	if req.verificationRequired {
		return torrent.Progress >= 1 && torrent.AmountLeft <= 0
	}
	if budget <= 0 {
		if req.monitorOnly {
			return torrent.Progress >= 1 && torrent.AmountLeft <= 0
		}
		return torrent.AmountLeft <= 0
	}
	if torrent.AmountLeft <= budget {
		return true
	}
	if torrent.AmountLeft > irrelevantResumeForgivenessCapBytes {
		return false
	}
	if req.forgivenessGranted {
		return true
	}
	granted, evalOK := s.missingRelevantBytesWithinBudget(ctx, instanceID, req.hash, budget)
	if !evalOK {
		req.forgivenessEvalFailed = true
		return false
	}
	if granted {
		if req.sawChecking {
			req.forgivenessGranted = true
		}
		log.Debug().
			Int("instanceID", instanceID).
			Stringer("hash", req.hash).
			Int64("amountLeft", torrent.AmountLeft).
			Int64("budgetBytes", budget).
			Msg("Auto-resume budget exceeded but the shortfall beyond it is only irrelevant files, allowing resume")
	}
	return granted
}

func (s *Settler) missingRelevantBytesWithinBudget(ctx context.Context, instanceID int, hash infohash.Hash, budget int64) (bool, bool) {
	ctx, cancel := context.WithTimeout(ctx, recheckAPITimeout)
	defer cancel()

	filesByHash, err := s.sync.GetTorrentFilesBatch(ctx, instanceID, []string{hash.String()}, qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh()})
	if err != nil {
		return false, false
	}
	files := filesByHash[hash.String()]
	if len(files) == 0 {
		return false, false
	}

	return relevantMissingFilesWithinBudget(files, budget, stringutils.DefaultNormalizer), true
}

func (s *Settler) processPendingRecheckResume(ctx context.Context, instanceID int, hash infohash.Hash, req *pendingResume, torrent qbt.Torrent) bool {
	if req.recheckPending {
		return s.sendPendingRecheck(ctx, instanceID, hash, req, torrent.State)
	}

	progress := torrent.Progress
	state := torrent.State

	var satisfiedResult *bool
	satisfied := func() bool {
		if satisfiedResult == nil {
			v := s.pendingResumeSatisfied(ctx, instanceID, req, torrent)
			satisfiedResult = &v
		}
		return *satisfiedResult
	}

	isChecking := observeChecking(req, state)
	if req.verificationRequired && !req.sawChecking && !req.awaitingResumeConfirmation {
		fastRecheckComplete := !req.monitorOnly && !req.recheckInterrupted && isPausedOrStopped(state) &&
			satisfied() && time.Since(req.addedAt) >= recheckFastCompleteMinElapsed
		if !fastRecheckComplete {
			return true
		}
	}
	if req.monitorOnly {
		return monitorVerdict(instanceID, hash, req, torrent, isChecking, satisfied)
	}

	if state == qbt.TorrentStateMissingFiles && req.recoverMissingFilesWithResume {
		return s.nudgeMissingFiles(ctx, instanceID, hash, req, progress)
	}

	if req.awaitingResumeConfirmation {
		return s.confirmResume(ctx, instanceID, hash, req, torrent, isChecking, satisfied)
	}

	if req.budgetBytes != nil && req.missingFilesResumeSucceeded &&
		isDownloadingOrQueued(state) &&
		torrent.AmountLeft > *req.budgetBytes && !req.forgivenessGranted {
		s.pauseOverBudget(ctx, instanceID, hash, req, torrent)
		return true
	}

	if !isChecking && satisfied() {
		req.readyPolls++
		if !req.sawChecking && req.readyPolls < recheckResumeStablePolls {
			return true
		}
		return s.resumePendingRecheck(ctx, instanceID, hash, req, progress, state)
	}

	if isDownloadingOrQueued(state) {
		return true
	}

	if req.sawChecking && progress == 0 && torrent.AmountLeft > 0 && isPausedOrStopped(state) && !req.forgivenessEvalFailed {
		s.reportRecheck(ctx, req, torrent)
	}

	if !isChecking && progress > 0 && !satisfied() {
		if req.forgivenessEvalFailed {
			return true
		}
		log.Warn().
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Stringer("gate", req.gate).
			Float64("progress", progress).
			Float64("threshold", req.threshold).
			Int64("amountLeft", torrent.AmountLeft).
			Int64("budgetBytes", pendingResumeBudgetForLog(req)).
			Str("linkedFile", req.blockedLinkedFile).
			Int64("linkedMissingBytes", req.blockedLinkedBytes).
			Msg(req.leftPausedMsg("Recheck completed below the resume gate, torrent left paused for manual review"))
		s.recordBlockedResume(ctx, req)
		return false
	}

	return true
}

func observeChecking(req *pendingResume, state qbt.TorrentState) bool {
	isPieceChecking := state == qbt.TorrentStateCheckingUp ||
		state == qbt.TorrentStateCheckingDl
	isChecking := isPieceChecking || state == qbt.TorrentStateCheckingResumeData
	if !isChecking {
		return false
	}
	if isPieceChecking {
		req.sawChecking = true
	} else if req.verificationRequired && req.sawChecking {
		req.sawChecking = false
		req.recheckInterrupted = true
		req.awaitingResumeConfirmation = false
	}
	req.readyPolls = 0
	req.resumeConfirmedPolls = 0
	req.forgivenessGranted = false
	return true
}

func monitorVerdict(instanceID int, hash infohash.Hash, req *pendingResume, torrent qbt.Torrent, isChecking bool, satisfied func() bool) bool {
	if isChecking {
		return true
	}
	if satisfied() {
		log.Debug().
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Stringer("gate", req.gate).
			Msg("Monitored recheck completed at 100%; torrent left paused per settings")
		return false
	}
	if torrent.Progress > 0 || req.sawChecking {
		log.Warn().
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Stringer("gate", req.gate).
			Float64("progress", torrent.Progress).
			Int64("amountLeft", torrent.AmountLeft).
			Msg("Monitored recheck completed below 100%; torrent left paused for manual review")
		return false
	}
	return true
}

func (s *Settler) nudgeMissingFiles(ctx context.Context, instanceID int, hash infohash.Hash, req *pendingResume, progress float64) bool {
	if req.missingFilesResumeSucceeded {
		return true
	}
	if req.missingFilesResumeAttempts >= maxMissingFilesResumeAttempts {
		log.Warn().
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Stringer("gate", req.gate).
			Int("attempts", req.missingFilesResumeAttempts).
			Msg("MissingFiles recheck recovery resume attempts exhausted")
		return false
	}

	req.missingFilesResumeAttempts++
	resumeCtx, resumeCancel := context.WithTimeout(ctx, recheckAPITimeout)
	err := s.sync.BulkAction(resumeCtx, instanceID, []string{hash.String()}, "resume")
	resumeCancel()
	if err != nil {
		log.Warn().
			Err(err).
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Float64("progress", progress).
			Int("attempt", req.missingFilesResumeAttempts).
			Int("maxAttempts", maxMissingFilesResumeAttempts).
			Stringer("gate", req.gate).
			Msg("Failed to resume missingFiles torrent during recheck recovery")
		return req.missingFilesResumeAttempts < maxMissingFilesResumeAttempts
	}

	req.missingFilesResumeSucceeded = true
	log.Debug().
		Int("instanceID", instanceID).
		Stringer("hash", hash).
		Float64("progress", progress).
		Float64("threshold", req.threshold).
		Int("attempt", req.missingFilesResumeAttempts).
		Msg("Resumed missingFiles torrent to continue post-add recheck recovery")
	return true
}

func (s *Settler) confirmResume(ctx context.Context, instanceID int, hash infohash.Hash, req *pendingResume, torrent qbt.Torrent, isChecking bool, satisfied func() bool) bool {
	progress, state := torrent.Progress, torrent.State
	if isRecheckResumeConfirmed(state) {
		req.resumeConfirmedPolls++
		if req.resumeConfirmedPolls < recheckResumeStablePolls {
			return true
		}
		log.Debug().
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Float64("progress", progress).
			Float64("threshold", req.threshold).
			Str("state", string(state)).
			Int("attempts", req.resumeAttempts).
			Msg("Confirmed torrent resumed after recheck")
		return false
	}

	req.resumeConfirmedPolls = 0
	if isChecking {
		return true
	}

	if isPausedOrStopped(state) && !satisfied() {
		if req.forgivenessEvalFailed {
			return true
		}
		log.Warn().
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Stringer("gate", req.gate).
			Float64("progress", progress).
			Float64("threshold", req.threshold).
			Int64("amountLeft", torrent.AmountLeft).
			Int64("budgetBytes", pendingResumeBudgetForLog(req)).
			Str("state", string(state)).
			Str("linkedFile", req.blockedLinkedFile).
			Int64("linkedMissingBytes", req.blockedLinkedBytes).
			Msg(req.leftPausedMsg("Recheck resume stopped below the resume gate, torrent left paused for manual review"))
		s.recordBlockedResume(ctx, req)
		return false
	}

	if isPausedOrStopped(state) && satisfied() {
		log.Debug().
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Float64("progress", progress).
			Float64("threshold", req.threshold).
			Str("state", string(state)).
			Int("attempts", req.resumeAttempts).
			Msg("Torrent still stopped after recheck resume, retrying")
		return s.resumePendingRecheck(ctx, instanceID, hash, req, progress, state)
	}

	return true
}

func (s *Settler) pauseOverBudget(ctx context.Context, instanceID int, hash infohash.Hash, req *pendingResume, torrent qbt.Torrent) {
	pauseCtx, pauseCancel := context.WithTimeout(ctx, recheckAPITimeout)
	err := s.sync.BulkAction(pauseCtx, instanceID, []string{hash.String()}, "pause")
	pauseCancel()
	if err != nil {
		log.Warn().
			Err(err).
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Int64("amountLeft", torrent.AmountLeft).
			Int64("budgetBytes", pendingResumeBudgetForLog(req)).
			Msg("Failed to pause over-budget torrent after missingFiles recovery")
	}
}

func (s *Settler) sendPendingRecheck(ctx context.Context, instanceID int, hash infohash.Hash, req *pendingResume, state qbt.TorrentState) bool {
	switch state { //nolint:exhaustive // only checking states change the send
	case qbt.TorrentStateCheckingResumeData:
		return true
	case qbt.TorrentStateCheckingUp, qbt.TorrentStateCheckingDl:
		req.recheckPending = false
		req.sawChecking = true
		return true
	}
	ctx, cancel := context.WithTimeout(ctx, recheckAPITimeout)
	err := s.sync.BulkAction(ctx, instanceID, []string{hash.String()}, "recheck")
	cancel()
	if err != nil {
		log.Debug().
			Err(err).
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Msg("Deferred post-add recheck failed, will retry")
		return true
	}
	req.recheckPending = false
	req.addedAt = time.Now()
	log.Debug().
		Int("instanceID", instanceID).
		Stringer("hash", hash).
		Msg("Sent deferred post-add recheck")
	return true
}

func (s *Settler) recordBlockedResume(ctx context.Context, req *pendingResume) {
	if req.blockedRun == nil || req.blockedLinkedFile == "" || s.runs == nil {
		return
	}
	run := req.blockedRun
	run.Status, run.Reason, run.Message = "failed", "linked_file_mismatch", req.leftPausedMsg("")
	ctx, cancel := context.WithTimeout(ctx, recheckAPITimeout)
	defer cancel()
	saveSeasonPackRun(ctx, s.runs, run)
}

func (s *Settler) resumePendingRecheck(ctx context.Context, instanceID int, hash infohash.Hash, req *pendingResume, progress float64, state qbt.TorrentState) bool {
	if req.resumeAttempts >= maxRecheckResumeAttempts {
		log.Warn().
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Stringer("gate", req.gate).
			Float64("progress", progress).
			Float64("threshold", req.threshold).
			Str("state", string(state)).
			Int("attempts", req.resumeAttempts).
			Msg("Recheck resume attempts exhausted, torrent left for manual review")
		return false
	}

	req.resumeAttempts++
	resumeCtx, resumeCancel := context.WithTimeout(ctx, recheckAPITimeout)
	err := s.sync.BulkAction(resumeCtx, instanceID, []string{hash.String()}, "resume")
	resumeCancel()
	if err != nil {
		log.Warn().
			Err(err).
			Int("instanceID", instanceID).
			Stringer("hash", hash).
			Float64("progress", progress).
			Float64("threshold", req.threshold).
			Str("state", string(state)).
			Int("attempt", req.resumeAttempts).
			Int("maxAttempts", maxRecheckResumeAttempts).
			Stringer("gate", req.gate).
			Msg("Failed to resume torrent after recheck")
		return req.resumeAttempts < maxRecheckResumeAttempts
	}

	req.awaitingResumeConfirmation = true
	log.Debug().
		Int("instanceID", instanceID).
		Stringer("hash", hash).
		Float64("progress", progress).
		Float64("threshold", req.threshold).
		Str("state", string(state)).
		Int("attempt", req.resumeAttempts).
		Msg("Resumed torrent after recheck completed, awaiting confirmation")
	return true
}

func (s *Settler) run(ctx context.Context) {
	pending := make(map[string]*pendingResume)
	ticker := time.NewTicker(recheckPollInterval)
	defer ticker.Stop()

	for {
		select {
		case req := <-s.queue:
			replacePending(ctx, pending, recheckResumeKey(req.instanceID, req.hash), req)

		case <-ticker.C:
			for instanceID, hashes := range expirePending(ctx, pending) {
				s.pollInstance(ctx, pending, instanceID, hashes)
			}

		case <-ctx.Done():
			log.Debug().
				Int("pendingCount", len(pending)).
				Msg("Recheck resume worker shutting down")
			return
		}
	}
}

func expirePending(ctx context.Context, pending map[string]*pendingResume) map[int][]infohash.Hash {
	byInstance := make(map[int][]infohash.Hash)
	for key, req := range pending {
		if time.Since(req.addedAt) > settleTimeout {
			message := "Recheck resume absolute timeout reached, removing from queue"
			switch {
			case req.recheckPending:
				message = "Deferred post-add recheck was never accepted, torrent left paused for manual review"
			case req.verificationRequired && !req.sawChecking:
				message = "Verification recheck transition was not observed, torrent left paused for manual review"
			}
			log.Warn().
				Int("instanceID", req.instanceID).
				Stringer("hash", req.hash).
				Stringer("gate", req.gate).
				Dur("elapsed", time.Since(req.addedAt)).
				Msg(message)
			req.recheck.Finish(ctx, runhistory.RecheckUnavailable, 0)
			delete(pending, key)
			continue
		}
		byInstance[req.instanceID] = append(byInstance[req.instanceID], req.hash)
	}
	return byInstance
}

func (s *Settler) pollInstance(ctx context.Context, pending map[string]*pendingResume, instanceID int, hashes []infohash.Hash) {
	torrentByHash, ok := s.torrentLookup(ctx, instanceID, hashes)
	if !ok {
		return
	}

	for _, hash := range hashes {
		key := recheckResumeKey(instanceID, hash)
		req := pending[key]
		if req == nil {
			continue
		}
		ref, found := torrentByHash[hash]
		if !found && req.recheckPending {
			continue
		}
		if !found {
			log.Debug().
				Int("instanceID", instanceID).
				Stringer("hash", hash).
				Msg("Torrent not found during recheck resume, removing from queue")
			req.recheck.Finish(ctx, runhistory.RecheckUnavailable, 0)
			delete(pending, key)
			continue
		}

		torrent := *ref
		canonicalHash, canonicalKey := rekeyPendingRecheckResume(ctx, pending, instanceID, hash, req, torrent)

		if !s.processPendingRecheckResume(ctx, instanceID, canonicalHash, req, torrent) {
			s.reportRecheck(ctx, req, torrent)
			delete(pending, key)
			delete(pending, canonicalKey)
		}
	}
}

func (s *Settler) torrentLookup(ctx context.Context, instanceID int, hashes []infohash.Hash) (map[infohash.Hash]*qbt.Torrent, bool) {
	apiCtx, cancel := context.WithTimeout(ctx, recheckAPITimeout)
	torrents, err := s.sync.GetTorrentRefs(apiCtx, instanceID, qbittorrent.TorrentRefFilter{Hashes: hashes})
	cancel()
	if err != nil {
		log.Debug().
			Err(err).
			Int("instanceID", instanceID).
			Int("hashCount", len(hashes)).
			Msg("Failed to get torrent states during recheck resume, will retry")
		return nil, false
	}

	torrentByHash := buildTorrentVariantLookup(torrents)
	if !missingVariantLookupHash(torrentByHash, hashes) {
		return torrentByHash, true
	}
	allCtx, allCancel := context.WithTimeout(ctx, recheckAPITimeout)
	allTorrents, allErr := s.sync.GetTorrentRefs(allCtx, instanceID, qbittorrent.TorrentRefFilter{})
	allCancel()
	if allErr != nil {
		log.Debug().
			Err(allErr).
			Int("instanceID", instanceID).
			Int("hashCount", len(hashes)).
			Msg("Failed to get full torrent state map during recheck resume, will retry")
		return nil, false
	}
	return buildTorrentVariantLookup(allTorrents), true
}

func rekeyPendingRecheckResume(
	ctx context.Context,
	pending map[string]*pendingResume,
	instanceID int,
	queuedHash infohash.Hash,
	req *pendingResume,
	torrent qbt.Torrent,
) (infohash.Hash, string) {
	canonicalHash, err := infohash.Parse(torrent.Hash)
	if err != nil {
		canonicalHash = queuedHash
	}
	canonicalKey := recheckResumeKey(instanceID, canonicalHash)
	key := recheckResumeKey(instanceID, queuedHash)
	if canonicalKey != key {
		delete(pending, key)
		replacePending(ctx, pending, canonicalKey, req)
	}
	req.hash = canonicalHash
	return canonicalHash, canonicalKey
}

func buildTorrentVariantLookup(torrents []*qbt.Torrent) map[infohash.Hash]*qbt.Torrent {
	torrentByHash := make(map[infohash.Hash]*qbt.Torrent, len(torrents))
	for _, torrent := range torrents {
		for _, raw := range [...]string{torrent.Hash, torrent.InfohashV1, torrent.InfohashV2} {
			if hash := parseHash(raw); !hash.IsZero() {
				torrentByHash[hash] = torrent
			}
		}
	}
	return torrentByHash
}

func missingVariantLookupHash(torrentByHash map[infohash.Hash]*qbt.Torrent, hashes []infohash.Hash) bool {
	for _, hash := range hashes {
		if _, found := torrentByHash[hash]; !found {
			return true
		}
	}
	return false
}
