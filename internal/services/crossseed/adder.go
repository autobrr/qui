// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/crossseedroute"
	"github.com/autobrr/qui/pkg/infohash"
)

type adderSync interface {
	AddTorrent(ctx context.Context, instanceID int, fileContent []byte, options map[string]string) (*qbt.TorrentAddResponse, error)
	HasTorrentByAnyHash(ctx context.Context, instanceID int, hashes []infohash.Hash) (*qbt.Torrent, bool, error)
	BulkAction(ctx context.Context, instanceID int, hashes []string, action string) error
	AwaitAdded(ctx context.Context, instanceID int, hashes []infohash.Hash) error
}

var _ adderSync = (*qbittorrent.SyncManager)(nil)

type Adder struct {
	sync               adderSync
	blocklist          *models.CrossSeedBlocklistStore
	settler            *Settler
	resumeBudget       func(context.Context) int64
	runExternalProgram func(ctx context.Context, instanceID int, hashes []string)
	routes             *crossseedroute.Service
}

func NewAdder(
	sync adderSync,
	blocklist *models.CrossSeedBlocklistStore,
	settler *Settler,
	routes *crossseedroute.Service,
	resumeBudget func(context.Context) int64,
	runExternalProgram func(ctx context.Context, instanceID int, hashes []string),
) *Adder {
	return &Adder{
		sync:               sync,
		blocklist:          blocklist,
		settler:            settler,
		routes:             routes,
		resumeBudget:       resumeBudget,
		runExternalProgram: runExternalProgram,
	}
}

type VerifyReason int

const (
	VerifyNone VerifyReason = iota
	VerifyTitleRescue
	VerifyRelaxed
	VerifyManual
	VerifyFixTag
)

type AddFacts struct {
	MappedFiles          bool
	PendingFiles         bool
	Align                bool
	RenameOnly           bool
	DiscMarker           string
	Verify               VerifyReason
	SizeOnlyAlbum        bool
	ExactMatch           bool
	UnvalidatedManual    bool
	SizeMismatch         bool
	UnsafePieces         bool
	UnsafeFallbackPieces bool
	FolderToRootless     bool
	PendingFileCollision bool
	ReflinkAdd           bool
	LinkFallback         bool
	LinkFallbackRecheck  bool
	LinkTree             bool
	PoolMember           bool
	LinkedPaths          map[string]struct{}
	recovery             recoveryLayout
	RecoverMissingFiles  bool
	ManualAssembly       bool
	LinkedReads          *linkedReads
	SeasonPackLinked     float64
	SeasonPackRun        *models.SeasonPackRun

	SkipRecheck            bool
	SkipAutoResume         bool
	StartRunning           bool
	SkipPieceBoundaryCheck bool
	DirScan                bool
}

const (
	sizeMismatchMessage         = "Content file sizes do not match - possible corruption or different release"
	unsafePiecesMessage         = "Skipped: extra files share pieces with content. Disable 'Piece boundary safety check' in Cross-Seed settings to allow"
	unsafeFallbackPiecesMessage = "Skipped: link-mode fallback files share pieces with unmaterialized files"
	folderToRootlessMessage     = "Skipped: cross-seed with extra files and rootless content requires hardlink or reflink mode to avoid scattering files in base directory"
	pendingFileCollisionMessage = "Skipped: a pending file collides with an existing file or cannot be verified safely; enable hardlink or reflink mode to cross-seed safely"
	skippedFixTagMessage        = "Skipped: the REPACK, PROPER, RERIP or version tag differs, so the files need a recheck. Disable 'Skip recheck' in Cross-Seed settings to allow"
	fixTagRecheckMessage        = " - REPACK, PROPER, RERIP or version tag differs, full recheck required"
)

func refuseAdd(status runresult.Reason, message string) AddVerdict {
	return AddVerdict{Refused: true, Status: status, Message: message}
}

type AddVerdict struct {
	Refused bool
	Status  runresult.Reason
	Message string

	paused       bool
	skipChecking bool
	settle       bool
	verify       bool
	gate         SettleGate
	linkRecheck  bool
}

func (f AddFacts) exactInPlace() bool {
	return f.ExactMatch && !f.Align && !f.PendingFiles
}

func (f AddFacts) alignmentPauses() bool {
	return (f.Align && (f.MappedFiles || f.DirScan)) || (f.SkipRecheck && f.RenameOnly)
}

func (f AddFacts) Verdict() AddVerdict {
	disc := f.DiscMarker != ""
	exactInPlace := f.exactInPlace()
	linkRecheck := f.LinkFallbackRecheck || (f.LinkFallback && !exactInPlace)
	if f.SkipRecheck && (f.RenameOnly || exactInPlace) {
		linkRecheck = false
	}
	alignRecheck := (f.Align || f.PendingFiles) && (!f.SkipRecheck || !f.RenameOnly)
	verify := f.Verify != VerifyNone
	sizeOnlyAlbum := f.SizeOnlyAlbum && !f.PendingFiles
	dirScanPendingTree := f.DirScan && f.LinkTree && f.PendingFiles

	switch {
	case f.SizeMismatch && !f.ReflinkAdd && !f.UnvalidatedManual:
		return refuseAdd(runresult.Rejected, sizeMismatchMessage)
	case f.UnsafePieces && !f.ReflinkAdd && !f.SkipPieceBoundaryCheck:
		return refuseAdd(runresult.UnsafePieces, unsafePiecesMessage)
	case f.UnsafeFallbackPieces && f.LinkFallback && !exactInPlace:
		return refuseAdd(runresult.UnsafePieces, unsafeFallbackPiecesMessage)
	case f.SkipRecheck && !f.ManualAssembly && !sizeOnlyAlbum && f.Verify == VerifyFixTag:
		return refuseAdd(runresult.SkippedRecheckFixTag, skippedFixTagMessage)
	case f.SkipRecheck && !f.ManualAssembly && !sizeOnlyAlbum && (verify || alignRecheck || disc || linkRecheck):
		return refuseAdd(runresult.SkippedRecheck, skippedRecheckMessage)
	case f.FolderToRootless && !f.UnvalidatedManual:
		return refuseAdd(runresult.RequiresLinkMode, folderToRootlessMessage)
	case f.PendingFileCollision && !f.UnvalidatedManual:
		return refuseAdd(runresult.RequiresLinkMode, pendingFileCollisionMessage)
	}

	v := AddVerdict{
		paused:       !f.StartRunning || verify || disc || linkRecheck || sizeOnlyAlbum || f.alignmentPauses() || (f.MappedFiles && f.PendingFiles),
		skipChecking: (!f.PendingFiles || f.Align) && !sizeOnlyAlbum && !verify,
		settle:       verify || disc || linkRecheck || alignRecheck || sizeOnlyAlbum || f.ManualAssembly,
		verify:       verify,
		linkRecheck:  linkRecheck,
	}
	if f.LinkTree {
		v.skipChecking = !f.ManualAssembly && !dirScanPendingTree && !sizeOnlyAlbum && !verify
		v.paused = f.SkipAutoResume || v.settle
	}
	if f.PoolMember {
		v.paused, v.settle = true, false
	}
	v.gate = f.settleGate(verify, disc, linkRecheck, sizeOnlyAlbum, dirScanPendingTree)
	return v
}

func (f AddFacts) settleGate(verify, disc, linkRecheck, sizeOnlyAlbum, dirScanPendingTree bool) SettleGate {
	switch {
	case f.SeasonPackLinked > 0:
		return GateThreshold
	case f.SkipAutoResume && f.Verify == VerifyTitleRescue:
		return GateMonitor
	case dirScanPendingTree:
		return GateAfterRecheck
	case verify:
		return GateVerify
	case disc || linkRecheck || f.DirScan || sizeOnlyAlbum || (f.MappedFiles && !f.PendingFiles && !f.LinkTree && !f.ReflinkAdd):
		return GateComplete
	default:
		return GateBudget
	}
}

type PreAddCheck struct {
	instanceID  int
	hashes      []infohash.Hash
	linkedReads *linkedReads
}

type AddOutcome int

const (
	AddRefused AddOutcome = iota
	AddAdded
	AddSettling
	AddPooled
	AddLeftPaused
)

const existsInThisInstance = "Torrent already exists in this instance"

type AddResult struct {
	Outcome  AddOutcome
	Status   runresult.Reason
	Message  string
	Existing *qbt.Torrent
	PauseErr error
	Err      error
	Settled  SettleOutcome
	Paused   bool
}

const blocklistCheckFailed = "Failed to check cross-seed blocklist"

func (a *Adder) Check(ctx context.Context, instanceID int, facts AddFacts, hashes ...infohash.Hash) (PreAddCheck, *AddResult) {
	check := PreAddCheck{instanceID: instanceID, hashes: infohash.NewSet(hashes...).Hashes(), linkedReads: facts.LinkedReads}

	if err := facts.LinkedReads.refresh(ctx, a.routes, instanceID); err != nil {
		return PreAddCheck{}, &AddResult{Status: runresult.Error, Message: err.Error(), Err: err}
	}
	existing, exists, err := a.sync.HasTorrentByAnyHash(ctx, instanceID, check.hashes)
	if err != nil {
		return PreAddCheck{}, &AddResult{Status: runresult.Error, Message: fmt.Sprintf("Failed to check existing torrents: %v", err), Err: err}
	}
	if exists && existing != nil {
		log.Debug().
			Int("instanceID", instanceID).
			Strs("torrentHashes", hashStrings(check.hashes)).
			Str("existingHash", existing.Hash).
			Str("existingName", existing.Name).
			Msg("Cross-seed apply skipped: torrent already exists in instance")
		return PreAddCheck{}, &AddResult{Status: runresult.Exists, Message: existsInThisInstance, Existing: existing}
	}
	if a.routes != nil {
		linked, where, err := a.routes.FindLinked(ctx, a.sync, instanceID, check.hashes)
		if err != nil {
			return PreAddCheck{}, &AddResult{Status: runresult.Error, Message: err.Error(), Err: err}
		}
		if linked != nil {
			log.Trace().
				Int("instanceID", instanceID).
				Strs("torrentHashes", hashStrings(check.hashes)).
				Str("existingHash", linked.Hash).
				Str("existingName", linked.Name).
				Str("linkedInstance", where).
				Msg("Cross-seed apply skipped: torrent already exists in a linked instance")
			return PreAddCheck{}, &AddResult{Status: runresult.Exists, Message: "Torrent already exists in " + where, Existing: linked}
		}
	}

	if a.blocklist != nil && !facts.ManualAssembly {
		blockedHash, blocked, err := a.blocklist.FindBlocked(ctx, instanceID, check.hashes)
		if err != nil {
			return PreAddCheck{}, &AddResult{Status: runresult.Error, Message: fmt.Sprintf("%s: %v", blocklistCheckFailed, err), Err: err}
		}
		if blocked {
			log.Info().
				Int("instanceID", instanceID).
				Strs("torrentHashes", hashStrings(check.hashes)).
				Stringer("blockedHash", blockedHash).
				Msg("Cross-seed apply skipped: infohash is blocked")
			return PreAddCheck{}, &AddResult{Status: runresult.Blocked, Message: "Blocked by cross-seed blocklist"}
		}
	}
	return check, nil
}

type AddPlacement struct {
	SavePath      string
	Category      string
	Tags          []string
	AutoTMM       bool
	ContentLayout string
}

func (p AddPlacement) options() map[string]string {
	options := map[string]string{"autoTMM": strconv.FormatBool(p.AutoTMM)}
	if p.SavePath != "" {
		options["savepath"] = p.SavePath
	}
	if p.Category != "" {
		options["category"] = p.Category
	}
	if len(p.Tags) > 0 {
		options["tags"] = strings.Join(p.Tags, ",")
	}
	if p.ContentLayout != "" {
		options["contentLayout"] = p.ContentLayout
	}
	KeepAtSavePath(options)
	return options
}

type AddRequest struct {
	Check     PreAddCheck
	Torrent   []byte
	Facts     AddFacts
	Placement AddPlacement
	AfterAdd  func(ctx context.Context, addedIDs []string) (hash string, ok bool)
}

func (a *Adder) Add(ctx context.Context, req AddRequest) AddResult {
	v := req.Facts.Verdict()
	if v.Refused {
		return AddResult{Status: v.Status, Message: v.Message}
	}
	instanceID := req.Check.instanceID

	options := req.Placement.options()
	paused := strconv.FormatBool(v.paused)
	options["paused"] = paused
	options["stopped"] = paused
	if v.skipChecking {
		options["skip_checking"] = "true"
	}

	response, err := a.sync.AddTorrent(ctx, instanceID, req.Torrent, options)
	if dup, ok := errors.AsType[*qbittorrent.DuplicateTorrentError](err); ok {
		log.Debug().
			Int("instanceID", instanceID).
			Strs("torrentHashes", hashStrings(req.Check.hashes)).
			Str("existingHash", dup.Existing.Hash).
			Str("existingName", dup.Existing.Name).
			Msg("Cross-seed add refused: torrent already exists in instance")
		return AddResult{Status: runresult.Exists, Message: existsInThisInstance, Existing: dup.Existing}
	}
	if err != nil {
		log.Error().
			Err(err).
			Int("instanceID", instanceID).
			Strs("torrentHashes", hashStrings(req.Check.hashes)).
			Msg("Failed to add cross-seed torrent")
		req.Check.linkedReads.noteAdd(ctx, err)
		return AddResult{Status: runresult.Error, Message: fmt.Sprintf("Failed to add torrent: %v", err), Err: err}
	}
	ctx = context.WithoutCancel(ctx)

	var message string
	if req.Facts.DiscMarker != "" {
		message += " - disc layout detected (" + req.Facts.DiscMarker + "), full recheck required"
	}
	if v.linkRecheck {
		message += " - link-mode filesystem fallback, full recheck required"
	}
	if req.Facts.Verify == VerifyFixTag {
		message += fixTagRecheckMessage
	}

	hash := req.Check.hashes[0].String()
	if req.AfterAdd != nil {
		var addedIDs []string
		if response != nil {
			addedIDs = response.AddedTorrentIds
		}
		activeHash, ok := req.AfterAdd(ctx, addedIDs)
		hash = cmp.Or(activeHash, hash)
		if !ok {
			result := AddResult{Outcome: AddLeftPaused, Message: message, Paused: v.paused}
			if !v.paused {
				result.PauseErr = a.writeAdded(ctx, instanceID, hash, "pause")
			}
			return result
		}
	}

	outcome := AddAdded
	var settled SettleOutcome
	switch {
	case v.settle:
		added := AddedTorrent{
			InstanceID:          instanceID,
			Hashes:              infohash.NewSet(append(infohash.ParseAll([]string{hash}), req.Check.hashes...)...).Hashes(),
			LinkedPaths:         req.Facts.LinkedPaths,
			recovery:            req.Facts.recovery,
			Gate:                v.gate,
			Verify:              v.verify,
			SkipAutoResume:      req.Facts.SkipAutoResume,
			RecoverMissingFiles: req.Facts.RecoverMissingFiles,
			Threshold:           req.Facts.SeasonPackLinked * seasonPackResumeSlack,
			SeasonPackRun:       req.Facts.SeasonPackRun,
		}
		if v.gate == GateBudget {
			added.Budget = a.resumeBudget(ctx)
		}
		settled = a.settler.Settle(ctx, added)
		message += settled.StatusSuffix()
		outcome = AddSettling
	case req.Facts.PoolMember:
		outcome = AddPooled
	case !v.paused:
	case req.Facts.SkipAutoResume:
		message += " - auto-resume skipped per settings"
	default:
		if err := a.writeAdded(ctx, instanceID, hash, "resume"); err != nil {
			log.Warn().
				Err(err).
				Int("instanceID", instanceID).
				Str("torrentHash", hash).
				Msg("Failed to resume cross-seed torrent after add")
			message += " - auto-resume failed, manual resume required"
		}
	}

	a.runExternalProgram(ctx, instanceID, hashStrings(req.Check.hashes))
	return AddResult{Outcome: outcome, Message: message, Settled: settled, Paused: v.paused}
}

func (a *Adder) writeAdded(ctx context.Context, instanceID int, hash, action string) error {
	if err := a.sync.AwaitAdded(ctx, instanceID, infohash.ParseAll([]string{hash})); err != nil {
		return err
	}
	return a.sync.BulkAction(ctx, instanceID, []string{hash}, action)
}
