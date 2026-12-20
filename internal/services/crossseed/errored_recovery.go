// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/externalprograms"
	"github.com/autobrr/qui/pkg/infohash"
)

type programRunner interface {
	Execute(ctx context.Context, req externalprograms.ExecuteRequest) externalprograms.ExecuteResult
}

func (s *Service) findAddedTorrent(ctx context.Context, instanceID int, hashes []string) (*qbt.Torrent, bool, error) {
	lookup := parseHashes(hashes...)
	for _, hash := range lookup {
		if hash.IsV2() {
			lookup = append(lookup, hash.TorrentID())
		}
	}
	s.waitForTorrentAvailability(ctx, instanceID, lookup, crossSeedRenameWaitTimeout)
	return s.syncManager.HasTorrentByAnyHash(ctx, instanceID, lookup)
}

func (s *Service) RunExternalProgram(ctx context.Context, instanceID int, hashes []string) {
	if ctx == nil {
		ctx = context.Background()
	} else {
		ctx = context.WithoutCancel(ctx)
	}

	settings, err := s.GetAutomationSettings(ctx)
	if err != nil {
		log.Error().Err(err).Msg("Failed to get automation settings for external program execution")
		return
	}

	if settings.RunExternalProgramID == nil {
		return
	}

	programID := *settings.RunExternalProgramID

	go func() {
		targetTorrent, found, err := s.findAddedTorrent(ctx, instanceID, hashes)
		if err != nil {
			log.Error().Err(err).Int("instanceId", instanceID).Strs("torrentHashes", hashes).Msg("Failed to get torrent for external program execution")
			return
		}

		if !found || targetTorrent == nil {
			log.Error().Strs("torrentHashes", hashes).Msg("Torrent not found for external program execution")
			return
		}

		log.Debug().
			Int("instanceId", instanceID).
			Strs("torrentHashes", hashes).
			Int("programId", programID).
			Msg("Executing external program for cross-seed injection")

		result := s.programRunner.Execute(ctx, externalprograms.ExecuteRequest{
			ProgramID:  programID,
			Torrent:    targetTorrent,
			InstanceID: instanceID,
		})

		if !result.Success {
			log.Error().
				Err(result.Error).
				Int("instanceId", instanceID).
				Strs("torrentHashes", hashes).
				Int("programId", programID).
				Msg("External program failed for cross-seed injection")
		} else {
			log.Debug().
				Int("instanceId", instanceID).
				Strs("torrentHashes", hashes).
				Int("programId", programID).
				Str("message", result.Message).
				Msg("External program executed for cross-seed injection")
		}
	}()
}

const (
	erroredRecoveryMaxErrorRetries = 3
	erroredRecoveryMaxCheckingTime = 25 * time.Minute
	erroredRecoveryPollInterval    = 2 * time.Second
)

type torrentRecoveryState struct {
	errorRetries      int
	progress          float64
	checkingStartTime time.Time
}

type recheckOutcome int

const (
	recheckPending recheckOutcome = iota
	recheckComplete
	recheckIncomplete
	recheckDropped
)

type recoverySync interface {
	GetTorrentRefs(ctx context.Context, instanceID int, filter qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error)
	GetAppPreferences(ctx context.Context, instanceID int) (qbt.AppPreferences, error)
	BulkAction(ctx context.Context, instanceID int, hashes []string, action string) error
}

type erroredRecovery struct {
	syncManager           recoverySync
	instanceID            int
	minCompletionProgress float64
	allHashes             []string
	torrentByHash         map[string]*qbt.Torrent
	states                map[string]*torrentRecoveryState
}

func recoverErroredTorrents(ctx context.Context, syncManager recoverySync, instanceID int, torrents []*qbt.Torrent) error {
	erroredTorrents := filterErroredTorrents(torrents)
	if len(erroredTorrents) == 0 {
		return nil
	}

	log.Info().
		Int("instanceID", instanceID).
		Int("count", len(erroredTorrents)).
		Msg("Found errored torrents, attempting batched recovery")

	r := &erroredRecovery{
		syncManager:           syncManager,
		instanceID:            instanceID,
		minCompletionProgress: 1.0 - defaultSizeMismatchTolerancePercent/100.0,
	}
	cacheTimeout := r.cacheTimeout(ctx)
	r.track(erroredTorrents)

	if err := syncManager.BulkAction(ctx, instanceID, r.allHashes, "pause"); err != nil {
		return fmt.Errorf("pause errored torrents: %w", err)
	}

	complete, incomplete := r.batchRecheck(ctx, r.allHashes)
	r.resumeRecovered(ctx, complete, "Failed to resume recovered torrents", "Successfully recovered errored torrent after first recheck")

	var phase2Complete []string
	if len(incomplete) > 0 {
		var err error
		phase2Complete, err = r.secondRecheck(ctx, incomplete, cacheTimeout)
		if err != nil {
			return err
		}
	}

	recoveredCount := len(complete) + len(phase2Complete)
	if recoveredCount > 0 {
		log.Info().
			Int("instanceID", instanceID).
			Int("recovered", recoveredCount).
			Int("total", len(erroredTorrents)).
			Msg("Errored torrent recovery completed")
	}

	return nil
}

func filterErroredTorrents(torrents []*qbt.Torrent) []*qbt.Torrent {
	var erroredTorrents []*qbt.Torrent
	for _, torrent := range torrents {
		if torrent.State == qbt.TorrentStateError || torrent.State == qbt.TorrentStateMissingFiles {
			erroredTorrents = append(erroredTorrents, torrent)
		}
	}
	return erroredTorrents
}

func (r *erroredRecovery) cacheTimeout(ctx context.Context) time.Duration {
	appPrefs, err := r.syncManager.GetAppPreferences(ctx, r.instanceID)
	if err != nil {
		log.Warn().Err(err).Int("instanceID", r.instanceID).Msg("Failed to get app preferences, using default cache timeout")
		appPrefs.DiskCacheTTL = 60
	}

	return max(time.Duration(appPrefs.DiskCacheTTL)*time.Second, 1*time.Second)
}

func (r *erroredRecovery) track(erroredTorrents []*qbt.Torrent) {
	r.allHashes = make([]string, len(erroredTorrents))
	r.torrentByHash = make(map[string]*qbt.Torrent, len(erroredTorrents))
	for i, t := range erroredTorrents {
		r.allHashes[i] = t.Hash
		r.torrentByHash[t.Hash] = t
	}

	r.states = make(map[string]*torrentRecoveryState, len(erroredTorrents))
	for _, hash := range r.allHashes {
		r.states[hash] = &torrentRecoveryState{}
	}
}

func (r *erroredRecovery) resumeRecovered(ctx context.Context, hashes []string, failMsg, successMsg string) {
	if len(hashes) == 0 {
		return
	}

	if err := r.syncManager.BulkAction(ctx, r.instanceID, hashes, "resume"); err != nil {
		log.Warn().Err(err).Int("count", len(hashes)).Msg(failMsg)
	}
	for _, hash := range hashes {
		t := r.torrentByHash[hash]
		log.Info().
			Int("instanceID", r.instanceID).
			Str("hash", hash).
			Str("name", t.Name).
			Float64("progress", r.states[hash].progress).
			Msg(successMsg)
	}
}

func (r *erroredRecovery) secondRecheck(ctx context.Context, incomplete []string, cacheTimeout time.Duration) ([]string, error) {
	log.Info().
		Int("instanceID", r.instanceID).
		Int("count", len(incomplete)).
		Dur("cacheTimeout", cacheTimeout).
		Msg("Waiting for disk cache timeout before second recheck of incomplete torrents")

	select {
	case <-time.After(cacheTimeout):
	case <-ctx.Done():
		return nil, ctx.Err()
	}

	for _, hash := range incomplete {
		r.states[hash].errorRetries = 0
	}

	phase2Complete, stillIncomplete := r.batchRecheck(ctx, incomplete)
	r.resumeRecovered(ctx, phase2Complete, "Failed to resume torrents recovered in phase 2", "Successfully recovered errored torrent after second recheck")

	for _, hash := range stillIncomplete {
		t := r.torrentByHash[hash]
		log.Warn().
			Int("instanceID", r.instanceID).
			Str("hash", hash).
			Str("name", t.Name).
			Float64("progress", r.states[hash].progress).
			Msg("Errored torrent not complete after second recheck, recovery failed")
	}

	return phase2Complete, nil
}

func (r *erroredRecovery) batchRecheck(ctx context.Context, hashes []string) (complete, incomplete []string) {
	if len(hashes) == 0 {
		return nil, nil
	}

	for _, h := range hashes {
		r.states[h].checkingStartTime = time.Time{}
	}

	if err := r.syncManager.BulkAction(ctx, r.instanceID, hashes, "recheck"); err != nil {
		log.Warn().Err(err).Int("instanceID", r.instanceID).Msg("Failed to trigger batch recheck")
		return nil, hashes
	}

	pending := make(map[string]bool, len(hashes))
	for _, h := range hashes {
		pending[h] = true
	}

	for len(pending) > 0 {
		if ctx.Err() != nil {
			for h := range pending {
				incomplete = append(incomplete, h)
			}
			return complete, incomplete
		}

		currentByHash, err := r.fetchPending(ctx, pending)
		if err != nil {
			log.Warn().Err(err).Int("instanceID", r.instanceID).Msg("Failed to check recheck progress")
			time.Sleep(erroredRecoveryPollInterval)
			continue
		}

		for hash := range pending {
			switch r.checkRecheck(ctx, hash, currentByHash) {
			case recheckComplete:
				complete = append(complete, hash)
				delete(pending, hash)
			case recheckIncomplete:
				incomplete = append(incomplete, hash)
				delete(pending, hash)
			case recheckDropped:
				delete(pending, hash)
			case recheckPending:
			}
		}

		if len(pending) > 0 {
			time.Sleep(erroredRecoveryPollInterval)
		}
	}

	return complete, incomplete
}

func (r *erroredRecovery) fetchPending(ctx context.Context, pending map[string]bool) (map[string]*qbt.Torrent, error) {
	pendingHashes := make([]string, 0, len(pending))
	for h := range pending {
		pendingHashes = append(pendingHashes, h)
	}

	currentTorrents, err := r.syncManager.GetTorrentRefs(ctx, r.instanceID, qbittorrent.TorrentRefFilter{Hashes: infohash.ParseAll(pendingHashes)})
	if err != nil {
		return nil, err
	}

	currentByHash := make(map[string]*qbt.Torrent, len(currentTorrents))
	for _, t := range currentTorrents {
		currentByHash[t.Hash] = t
	}
	return currentByHash, nil
}

func (r *erroredRecovery) checkRecheck(ctx context.Context, hash string, currentByHash map[string]*qbt.Torrent) recheckOutcome {
	current, exists := currentByHash[hash]
	if !exists {
		log.Warn().Str("hash", hash).Msg("Torrent disappeared during recheck")
		return recheckDropped
	}

	switch current.State {
	case qbt.TorrentStatePausedDl, qbt.TorrentStatePausedUp, qbt.TorrentStateStoppedDl, qbt.TorrentStateStoppedUp:
		r.states[hash].progress = current.Progress
		if current.Progress >= r.minCompletionProgress {
			return recheckComplete
		}
		return recheckIncomplete
	case qbt.TorrentStateCheckingDl, qbt.TorrentStateCheckingUp, qbt.TorrentStateCheckingResumeData:
		return r.checkChecking(hash, current)
	case qbt.TorrentStateError, qbt.TorrentStateMissingFiles:
		return r.retryErrored(ctx, hash, current)
	default:
		return recheckPending
	}
}

func (r *erroredRecovery) checkChecking(hash string, current *qbt.Torrent) recheckOutcome {
	state := r.states[hash]
	if state.checkingStartTime.IsZero() {
		state.checkingStartTime = time.Now()
		return recheckPending
	}
	if time.Since(state.checkingStartTime) <= erroredRecoveryMaxCheckingTime {
		return recheckPending
	}

	log.Warn().
		Str("hash", hash).
		Dur("checkingDuration", time.Since(state.checkingStartTime)).
		Msg("Torrent recheck timed out after extended checking")
	state.progress = current.Progress
	return recheckIncomplete
}

func (r *erroredRecovery) retryErrored(ctx context.Context, hash string, current *qbt.Torrent) recheckOutcome {
	state := r.states[hash]
	state.errorRetries++
	state.checkingStartTime = time.Time{}
	if state.errorRetries > erroredRecoveryMaxErrorRetries {
		log.Warn().
			Int("instanceID", r.instanceID).
			Str("hash", hash).
			Str("state", string(current.State)).
			Int("retries", state.errorRetries).
			Msg("Torrent still in error state after max retries")
		state.progress = current.Progress
		return recheckDropped
	}

	log.Debug().
		Int("instanceID", r.instanceID).
		Str("hash", hash).
		Str("state", string(current.State)).
		Int("retry", state.errorRetries).
		Msg("Torrent in error state, retrying recheck")

	if err := r.syncManager.BulkAction(ctx, r.instanceID, []string{hash}, "pause"); err != nil {
		log.Warn().Err(err).Str("hash", hash).Msg("Failed to pause errored torrent for retry")
	}
	time.Sleep(500 * time.Millisecond)
	if err := r.syncManager.BulkAction(ctx, r.instanceID, []string{hash}, "recheck"); err != nil {
		log.Warn().Err(err).Str("hash", hash).Msg("Failed to recheck errored torrent for retry")
	}
	return recheckPending
}
