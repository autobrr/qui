// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/pkg/infohash"
)

type transferRunner interface {
	StartPreviewed(ctx context.Context, req transfer.Request, preview *transfer.Preview) (int64, error)
	Preview(ctx context.Context, req transfer.Request) (*transfer.Preview, error)
}

const transferHold = time.Hour

func (s *Service) SetTransferRunner(runner transferRunner) {
	s.transferRunner = runner
	s.transferHolds = make(map[string]time.Time)
}

type pendingTransfer struct {
	hash          infohash.Hash
	torrent       qbt.Torrent
	trackerDomain string
	action        *models.TransferToInstanceAction
	savePath      transfer.Part
	category      transfer.Part
	allowed       transfer.Allowed
	rule          ruleRef
	failureReason string
	exportsToDo   map[infohash.Hash]int
	preview       *transfer.Preview
	previewErr    error
	editsBefore   [2]uint64
}

func (s *Service) now() time.Time {
	if s.clock != nil {
		return s.clock()
	}
	return time.Now()
}

func transferHoldKey(instanceID int, hash infohash.Hash) string {
	return fmt.Sprintf("%d:%s", instanceID, hash)
}

func (s *Service) planTransfer(ctx context.Context, instanceID int, hash string, torrent qbt.Torrent, state *torrentDesiredState, evalCtx *EvalContext, failedTargets map[int]bool) (pendingTransfer, bool) {
	action := state.transferToInstance
	parsed, _ := infohash.Parse(hash)
	s.mu.RLock()
	until, held := s.transferHolds[transferHoldKey(instanceID, parsed)]
	s.mu.RUnlock()
	if held && s.now().Before(until) {
		return pendingTransfer{}, false
	}
	if !failedTargets[action.TargetInstanceID] {
		checkCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		_, exists, err := s.targetLookup.HasTorrentByAnyHash(checkCtx, action.TargetInstanceID, []infohash.Hash{parsed})
		cancel()
		if err != nil {
			failedTargets[action.TargetInstanceID] = true
		} else if exists {
			return pendingTransfer{}, false
		}
	}

	pending := pendingTransfer{hash: parsed, torrent: torrent, action: action, rule: state.transferToInstanceRule}
	var err error
	if pending.category, err = transfer.ParseCategory(action.Category, action.CategoryFromSource); err != nil {
		pending.failureReason = err.Error()
	}
	if pending.savePath, err = transfer.ParseSavePath(action.SavePath, action.SavePathFromSource); err != nil {
		pending.failureReason = err.Error()
	}
	if action.SavePath != "" && !action.SavePathFromSource {
		resolved, ok := renderExportSavePath(action.SavePath, torrent, state, evalCtx)
		if !ok {
			pending.failureReason = "Save path template resolution failed"
		}
		pending.savePath = transfer.Given(resolved)
		d := fsops.ClientPaths(torrent.SavePath)
		if ok && d.Clean(resolved) == d.Clean(torrent.SavePath) && followsCurrentSavePath(action.SavePath, torrent, state, evalCtx, resolved) {
			pending.savePath = transfer.FromSource()
		}
	}
	return pending, true
}

func allowMatched(transfers []pendingTransfer) {
	matched := map[int][]infohash.Hash{}
	for _, pending := range transfers {
		if pending.action.LeaveCrossSeeds {
			matched[pending.rule.id] = append(matched[pending.rule.id], pending.hash)
		}
	}
	allowed := make(map[int]transfer.Allowed, len(matched))
	for id, hashes := range matched {
		allowed[id] = transfer.Only(hashes...)
	}
	for i := range transfers {
		transfers[i].allowed = allowed[transfers[i].rule.id]
	}
}

func followsCurrentSavePath(path string, torrent qbt.Torrent, state *torrentDesiredState, evalCtx *EvalContext, resolved string) bool {
	if !strings.Contains(path, "{{") {
		return false
	}
	tmpl, err := getPathTemplate(path, evalCtx)
	if err != nil {
		return false
	}
	data := torrentPathData(path, torrent, state, evalCtx)
	data[currentSavePathVariable] = torrent.SavePath + "-"
	other, err := executeParsedPathTemplate(tmpl, data)
	return err == nil && other != resolved
}

func transfersAfterMoves(transfers []pendingTransfer, moved map[string]ruleRef) []pendingTransfer {
	ready := transfers[:0]
	for _, pending := range transfers {
		if _, movesNow := moved[pending.hash.String()]; movesNow || pending.torrent.State == qbt.TorrentStateMoving {
			continue
		}
		ready = append(ready, pending)
	}
	return ready
}

func transfersAfterExports(transfers []pendingTransfer, exports []pendingExportToInstance) []pendingTransfer {
	toDo := make(map[infohash.Hash]int, len(exports))
	for _, export := range exports {
		if hash, err := infohash.Parse(export.hash); err == nil && export.mark != exportAlreadyOnTarget {
			toDo[hash] = export.action.TargetInstanceID
		}
	}
	ready := transfers[:0]
	for _, pending := range transfers {
		pending.exportsToDo = toDo
		if !pending.takesExport([]transfer.Member{{Hash: pending.hash}}) {
			ready = append(ready, pending)
		}
	}
	return ready
}

func (p pendingTransfer) takesExport(members []transfer.Member) bool {
	return slices.ContainsFunc(members, func(member transfer.Member) bool {
		target, waits := p.exportsToDo[member.Hash]
		return waits && target != p.action.TargetInstanceID
	})
}

func (p pendingTransfer) request(instanceID int) transfer.Request {
	return transfer.Request{
		SourceInstanceID: instanceID,
		Hash:             p.hash.String(),
		TargetInstanceID: p.action.TargetInstanceID,
		Placement:        transfer.PlacementRequest{SavePath: p.savePath, Category: p.category, Tags: p.action.Tags, TagsFromSource: p.action.TagsFromSource},
		LeaveCrossSeeds:  p.action.LeaveCrossSeeds,
		Allowed:          p.allowed,
		Options: transfer.Options{After: transfer.After(p.action.After), LeaveStopped: p.action.LeaveStopped,
			ForcedWay: transfer.ForcedWays[p.action.Way]},
		StartedBy: transfer.StartedByRule,
		RuleID:    new(p.rule.id),
	}
}

func (s *Service) edits(source, target int) [2]uint64 {
	if s.syncManager == nil {
		return [2]uint64{}
	}
	return [2]uint64{s.syncManager.Edits(source), s.syncManager.Edits(target)}
}

func quiet(err error) bool {
	return errors.Is(err, transfer.ErrClaimed) || errors.Is(err, transfer.ErrWaitsForUser) ||
		errors.Is(err, transfer.ErrStays) || errors.Is(err, transfer.ErrMoving)
}

const startTries = 3

func (s *Service) startTransfer(ctx context.Context, instanceID int, pending *pendingTransfer, taken *infohash.Set) (started bool, err error) {
	for range startTries {
		if pending.previewErr != nil && s.edits(instanceID, pending.action.TargetInstanceID) != pending.editsBefore &&
			!s.admit(ctx, instanceID, pending, taken) {
			return false, nil
		}
		if pending.previewErr != nil {
			return true, pending.previewErr
		}
		_, err := s.transferRunner.StartPreviewed(ctx, pending.request(instanceID), pending.preview)
		switch {
		case quiet(err):
			return false, nil
		case !errors.Is(err, transfer.ErrPlanStale):
			return true, err
		case !s.admit(ctx, instanceID, pending, taken):
			return false, nil
		}
	}
	return false, nil
}

func (s *Service) startTransfers(ctx context.Context, instanceID int, transfers []pendingTransfer, summary *automationSummary) {
	taken := infohash.NewSet()
	for _, pending := range transfers {
		if pending.preview != nil {
			for _, hash := range heldBy(pending.preview) {
				taken.Add(hash)
			}
		}
	}
	for i, pending := range transfers {
		reason := pending.failureReason
		var err error
		if reason == "" {
			var started bool
			if started, err = s.startTransfer(ctx, instanceID, &pending, taken); !started && err == nil {
				continue
			}
		}
		if err != nil && ctx.Err() != nil {
			log.Warn().Err(err).Int("instanceID", instanceID).Int("waiting", len(transfers)-i).
				Msg("automations: the run ended before each Transfer to Instance started")
			return
		}
		if reason == "" && err != nil {
			reason = err.Error()
		}
		outcome := models.ActivityOutcomeSuccess
		if reason != "" {
			outcome = models.ActivityOutcomeFailed
			s.mu.Lock()
			s.transferHolds[transferHoldKey(instanceID, pending.hash)] = s.now().Add(transferHold)
			s.mu.Unlock()
			log.Warn().Int("instanceID", instanceID).Str("hash", pending.hash.String()).Str("reason", reason).
				Msg("automations: Transfer to Instance did not start")
		}
		activity := &models.AutomationActivity{
			InstanceID:    instanceID,
			Hash:          pending.hash.String(),
			TorrentName:   pending.torrent.Name,
			TrackerDomain: pending.trackerDomain,
			Action:        models.ActivityActionTransferredToInstance,
			RuleID:        new(pending.rule.id),
			RuleName:      pending.rule.name,
			Outcome:       outcome,
			Reason:        reason,
		}
		activity.Details, _ = json.Marshal(transferDetails{TargetInstanceID: pending.action.TargetInstanceID, Count: 1}) //nolint:errchkjson // int fields cannot fail to encode
		summary.recordActivity(activity, 1)
		if s.activityStore != nil {
			if err := s.activityStore.Create(ctx, activity, nil); err != nil {
				log.Warn().Err(err).Str("hash", pending.hash.String()).Int("instanceID", instanceID).Msg("automations: failed to record activity")
			}
		}
	}
}

type transferDetails struct {
	TargetInstanceID int          `json:"targetInstanceId"`
	Way              transfer.Way `json:"way,omitempty"`
	Count            int          `json:"count"`
	Linked           int          `json:"linked,omitzero"`
	Refused          bool         `json:"refused,omitzero"`
}

func (s *Service) admitTransfers(ctx context.Context, instanceID int, transfers []pendingTransfer) []pendingTransfer {
	taken := infohash.NewSet()
	admitted := transfers[:0]
	for _, pending := range transfers {
		if s.admit(ctx, instanceID, &pending, taken) {
			admitted = append(admitted, pending)
		}
	}
	return admitted
}

func (s *Service) admit(ctx context.Context, instanceID int, pending *pendingTransfer, taken *infohash.Set) bool {
	own := infohash.NewSet()
	if pending.preview != nil {
		own = infohash.NewSet(heldBy(pending.preview)...)
	}
	theirs := func(hash infohash.Hash) bool { return taken.Has(hash) && !own.Has(hash) }
	if theirs(pending.hash) {
		return false
	}
	if pending.failureReason == "" {
		pending.editsBefore = s.edits(instanceID, pending.action.TargetInstanceID)
		pending.preview, pending.previewErr = s.transferRunner.Preview(ctx, pending.request(instanceID))
		if quiet(pending.previewErr) {
			return false
		}
	}
	if preview := pending.preview; preview != nil {
		if pending.takesExport(preview.Members) || slices.ContainsFunc(heldBy(preview), theirs) {
			return false
		}
		for _, hash := range heldBy(preview) {
			taken.Add(hash)
		}
	}
	return true
}

func heldBy(preview *transfer.Preview) []infohash.Hash {
	held := make([]infohash.Hash, 0, len(preview.Members)+len(preview.Left)+len(preview.Versions))
	for _, member := range preview.Members {
		held = append(held, member.Hash)
	}
	held = append(held, preview.Left...)
	return append(held, preview.Versions...)
}

func (s *Service) recordDryRunTransfers(ctx context.Context, r *stepRun, transfers []pendingTransfer) {
	type group struct {
		target int
		way    transfer.Way
	}
	var order []group
	items := map[group][]models.ActivityTorrent{}
	linked := map[group]int{}
	for _, pending := range transfers {
		reason := pending.failureReason
		if reason == "" && pending.previewErr != nil {
			reason = pending.previewErr.Error()
		}
		item := buildRunItemFromHash(pending.hash.String(), r.torrentByHash, r.scope)
		if reason != "" {
			r.record(ctx, stepActivity{
				action:  models.ActivityActionTransferredToInstance,
				hash:    pending.hash.String(),
				reason:  reason,
				details: transferDetails{TargetInstanceID: pending.action.TargetInstanceID, Count: 1, Refused: true},
				items:   func() []models.ActivityTorrent { return []models.ActivityTorrent{item} },
			})
			continue
		}
		preview := pending.preview
		item.Size = new(preview.Bytes)
		key := group{pending.action.TargetInstanceID, preview.Way}
		if _, ok := items[key]; !ok {
			order = append(order, key)
		}
		items[key] = append(items[key], item)
		linked[key] += preview.Linked
	}
	for _, key := range order {
		groupItems := items[key]
		sortActivityRunItems(groupItems)
		r.record(ctx, stepActivity{
			action:  models.ActivityActionTransferredToInstance,
			details: transferDetails{TargetInstanceID: key.target, Way: key.way, Count: len(groupItems), Linked: linked[key]},
			items:   func() []models.ActivityTorrent { return groupItems },
		})
	}
}
