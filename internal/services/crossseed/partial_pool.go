// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/fsops"
	localbackend "github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/hardlinktree"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/reflinktree"
	"github.com/autobrr/qui/pkg/stringutils"
)

const (
	partialPoolActiveRecoveryInterval = 10 * time.Second
	partialPoolSettledAuditInterval   = 10 * time.Minute
	partialPoolRecheckPollSyncTimeout = 5 * time.Second
	partialPoolRecheckObserveTimeout  = 30 * time.Second
	partialPoolStallWindow            = 15 * time.Minute
	partialPoolCooldown               = 30 * time.Minute
	partialPoolRecheckGrace           = 20 * time.Second

	partialPoolRecheckUnobserved = "piece-check start was not observed after the recheck request"
	partialPoolRecoveryExhausted = "partial pool error recovery attempts exhausted"
	partialPoolRecoveryLimit     = 3

	partialPoolReflinkStagingPrefix    = ".qui-partial-pool-reflink-"
	partialPoolReflinkStagingOwner     = ".owner-v1"
	partialPoolReflinkStagingOwnerData = "qui partial pool reflink staging v1\n"
	partialPoolReflinkStagingClone     = "clone"
	partialPoolReflinkProbeSource      = ".reflink_probe_src_"
	partialPoolReflinkProbeDestination = ".reflink_probe_dst_"
)

var (
	partialPoolRecheckPollInterval = 100 * time.Millisecond
	partialPoolAdmissionHold       = 2 * time.Second
)

type partialPoolSync interface {
	TorrentRefs(ctx context.Context, instanceID int, read qbittorrent.TorrentRead) ([]*qbt.Torrent, error)
	GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error)
	TorrentRefsByHash(ctx context.Context, instanceID int, hashes []infohash.Hash, freshness qbittorrent.TorrentFreshness) ([]*qbt.Torrent, error)
	BulkAction(ctx context.Context, instanceID int, hashes []string, action string) error
	AwaitAdded(ctx context.Context, instanceID int, hashes []infohash.Hash) error
	RecheckAdded(ctx context.Context, instanceID int, hashes []infohash.Hash) error
}

type partialPoolCoordinator struct {
	automationStore     *models.CrossSeedStore
	instanceStore       instanceProvider
	syncManager         partialPoolSync
	reflinkMaterializer func(ctx context.Context, baseDir string, plan *hardlinktree.TreePlan) (*fsops.TreeCreateResult, error)
	settings            func(context.Context) (*models.CrossSeedAutomationSettings, error)

	partialPoolWake                       chan partialPoolWake
	partialPoolFullScanPending            atomic.Bool
	partialPoolAdmissionMaterializationMu sync.Mutex
	partialPoolCreatedMu                  sync.Mutex
	partialPoolCreated                    map[int64]*hardlinktree.Created
	partialPoolRejectedPairs              sync.Map

	partialPoolPropagationRollback func(*hardlinktree.Created) error
	partialPoolTorrentRefresher    func(context.Context, map[int64]*partialPoolMemberSnapshot, ...*models.CrossSeedPartialPoolMember) bool
}

func newPartialPoolCoordinator(reader *sourceReader, store *models.CrossSeedStore, syncManager partialPoolSync) *partialPoolCoordinator {
	return &partialPoolCoordinator{
		automationStore: store,
		instanceStore:   reader.instanceStore,
		syncManager:     syncManager,
		settings:        reader.GetAutomationSettings,
		partialPoolWake: make(chan partialPoolWake, 100),
	}
}

type partialPoolWake struct {
	poolID     int64
	instanceID int
	hash       string
}

type partialPoolPropagationPair struct {
	sourceFileID int64
	targetFileID int64
	sourceRoot   string
	targetRoot   string
}

func partialPoolPropagationPairKey(
	sourceMember *models.CrossSeedPartialPoolMember,
	sourceFile *models.CrossSeedPartialPoolMemberFile,
	targetMember *models.CrossSeedPartialPoolMember,
	targetFile *models.CrossSeedPartialPoolMemberFile,
) partialPoolPropagationPair {
	return partialPoolPropagationPair{
		sourceFileID: sourceFile.ID,
		targetFileID: targetFile.ID,
		sourceRoot:   sourceMember.RootPath,
		targetRoot:   targetMember.RootPath,
	}
}

func (s *partialPoolCoordinator) rejectPartialPoolPropagationPair(
	sourceMember *models.CrossSeedPartialPoolMember,
	sourceFile *models.CrossSeedPartialPoolMemberFile,
	targetMember *models.CrossSeedPartialPoolMember,
	targetFile *models.CrossSeedPartialPoolMemberFile,
) {
	s.partialPoolRejectedPairs.Store(partialPoolPropagationPairKey(sourceMember, sourceFile, targetMember, targetFile), struct{}{})
}

func (s *partialPoolCoordinator) partialPoolPropagationPairRejected(
	sourceMember *models.CrossSeedPartialPoolMember,
	sourceFile *models.CrossSeedPartialPoolMemberFile,
	targetMember *models.CrossSeedPartialPoolMember,
	targetFile *models.CrossSeedPartialPoolMemberFile,
) bool {
	_, rejected := s.partialPoolRejectedPairs.Load(partialPoolPropagationPairKey(sourceMember, sourceFile, targetMember, targetFile))
	return rejected
}

func isCrossDeviceLinkError(err error) bool {
	return errors.Is(err, syscall.EXDEV) || partialPoolPlatformCrossDeviceError(err)
}

func (s *partialPoolCoordinator) wake(wake partialPoolWake) {
	if s == nil || s.partialPoolWake == nil {
		return
	}
	select {
	case s.partialPoolWake <- wake:
	default:
		s.partialPoolFullScanPending.Store(true)
	}
}

func (s *partialPoolCoordinator) joinEnabled(ctx context.Context, instance *models.Instance, hasExtras bool, req *CrossSeedRequest, requireComplete bool) bool {
	if s == nil || s.automationStore == nil || instance == nil || req == nil || !hasExtras || requireComplete ||
		req.SkipRecheck || req.SkipAutoResume || models.FilesystemAccessMode(instance) != models.FilesystemModeLocal {
		return false
	}
	settings, err := s.settings(ctx)
	return err == nil && settings != nil && settings.PooledPartialCompletionEnabled
}

func partialPoolCanonicalTorrentKey(torrent *qbt.Torrent) string {
	if torrent == nil {
		return ""
	}
	if hashes := parseHashes(torrent.InfohashV1, torrent.InfohashV2, torrent.Hash); len(hashes) > 0 {
		return hashes[0].String()
	}
	return ""
}

func partialPoolTorrentAliases(torrent *qbt.Torrent) []string {
	if torrent == nil {
		return nil
	}
	return hashAliases(torrent.InfohashV1, torrent.InfohashV2, torrent.Hash)
}

func partialPoolParsedIdentity(torrentBytes []byte) (key, infohashV1, infohashV2 string, descriptors []partialPoolFileDescriptor, err error) {
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	if err != nil {
		return "", "", "", nil, err
	}
	descriptors, err = buildPartialPoolFileDescriptors(meta.Info)
	if err != nil {
		return "", "", "", nil, err
	}
	if meta.Info != nil && meta.Info.HasV1() {
		infohashV1 = meta.HashV1.String()
	}
	if meta.Info != nil && meta.Info.HasV2() {
		infohashV2 = meta.HashV2.String()
	}
	key = infohashV1
	if key == "" {
		key = infohashV2
	}
	if key == "" {
		return "", "", "", nil, errors.New("partial pool torrent has no usable identity")
	}
	return key, infohashV1, infohashV2, descriptors, nil
}

func (s *partialPoolCoordinator) join(
	ctx context.Context,
	candidate CrossSeedCandidate,
	torrentBytes []byte,
	addedTorrentIDs []string,
	req *CrossSeedRequest,
	matchedTorrent *qbt.Torrent,
	mode, rootPath string,
	materializedFiles []hardlinktree.TorrentFile,
	replaceablePaths map[string]struct{},
	descriptors []partialPoolFileDescriptor,
) (*models.CrossSeedPartialPool, *models.CrossSeedPartialPoolMember, error) {
	if s == nil || s.automationStore == nil || s.syncManager == nil {
		return nil, nil, errors.New("partial pool storage or qBittorrent service unavailable")
	}
	memberKey, infohashV1, infohashV2, parsedDescriptors, err := partialPoolParsedIdentity(torrentBytes)
	if err != nil {
		return nil, nil, err
	}
	if len(descriptors) == 0 {
		descriptors = parsedDescriptors
	}

	files, err := s.addedPartialPoolFiles(ctx, candidate.InstanceID, addedTorrentIDs, memberKey, infohashV1, infohashV2)
	if err != nil {
		return nil, nil, err
	}

	materializedPaths := make(map[string]struct{}, len(materializedFiles))
	for _, file := range materializedFiles {
		materializedPaths[file.Path] = struct{}{}
	}
	fileRows, missingBytes, err := buildPartialPoolAdmissionFiles(descriptors, files, materializedPaths)
	if err != nil {
		return nil, nil, err
	}
	for i := range fileRows {
		_, fileRows[i].ReplaceableAtAdd = replaceablePaths[fileRows[i].RelativePath]
	}

	matchedKey := partialPoolCanonicalTorrentKey(matchedTorrent)
	matchedAliases := partialPoolTorrentAliases(matchedTorrent)
	if matchedKey == "" {
		return nil, nil, errors.New("matched partial pool source has no identity")
	}

	sourceInstanceID := 0
	sourceKey := ""
	var sourceAliases []string
	if sourceHash := req.SearchDecision.SourceHash; req.SearchDecision.SourceInstanceID > 0 && !sourceHash.IsZero() {
		sourceInstanceID = req.SearchDecision.SourceInstanceID
		sourceKey = sourceHash.String()
		sourceAliases = []string{sourceKey}
		refs, sourceErr := s.syncManager.TorrentRefsByHash(ctx, sourceInstanceID, []infohash.Hash{sourceHash}, qbittorrent.TorrentsCached())
		if sourceTorrent, found := qbittorrent.FirstTorrent(refs); sourceErr == nil && found {
			sourceKey = partialPoolCanonicalTorrentKey(sourceTorrent)
			sourceAliases = partialPoolTorrentAliases(sourceTorrent)
		}
	}

	s.partialPoolAdmissionMaterializationMu.Lock()
	defer s.partialPoolAdmissionMaterializationMu.Unlock()
	return s.automationStore.RegisterPartialPoolMember(ctx, models.CrossSeedPartialPoolRegistration{
		SourceInstanceID:  sourceInstanceID,
		SourceTorrentKey:  sourceKey,
		SourceAliases:     sourceAliases,
		MatchedInstanceID: candidate.InstanceID,
		MatchedTorrentKey: matchedKey,
		MatchedAliases:    matchedAliases,
		Member: models.CrossSeedPartialPoolMember{
			InstanceID:   candidate.InstanceID,
			TorrentKey:   memberKey,
			InfoHashV1:   infohashV1,
			InfoHashV2:   infohashV2,
			Mode:         mode,
			RootPath:     rootPath,
			Status:       models.CrossSeedPartialPoolMemberStatusVerifying,
			MissingBytes: missingBytes,
			Reason:       models.PartialPoolReasonOf(models.PartialPoolReasonRecheckPending),
		},
		Files: fileRows,
	})
}

func (s *partialPoolCoordinator) addedPartialPoolFiles(ctx context.Context, instanceID int, addedTorrentIDs []string, memberKey, infohashV1, infohashV2 string) (qbt.TorrentFiles, error) {
	memberAliases := hashAliases(memberKey, infohashV1, infohashV2)
	fetchHash := ""
	if responseIDs := hashAliases(addedTorrentIDs...); len(responseIDs) > 0 {
		fetchHash = responseIDs[0]
	} else {
		refs, resolveErr := s.syncManager.TorrentRefsByHash(ctx, instanceID, infohash.ParseAll(memberAliases), qbittorrent.TorrentsCached())
		if resolveErr != nil {
			return nil, fmt.Errorf("resolve added partial pool torrent: %w", resolveErr)
		}
		if addedTorrent, found := qbittorrent.FirstTorrent(refs); found {
			fetchHash = addedTorrent.Hash
			if fetchHash == "" {
				fetchHash = partialPoolCanonicalTorrentKey(addedTorrent)
			}
		}
	}
	if fetchHash == "" {
		fetchHash = memberKey
	}
	filesByHash, err := s.syncManager.GetTorrentFilesBatch(ctx, instanceID, []string{fetchHash}, qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh(), AfterAdd: true})
	if err != nil {
		return nil, fmt.Errorf("refresh added partial pool files: %w", err)
	}
	files := filesByHash[fetchHash]
	if len(files) == 0 {
		for _, alias := range hashAliases(fetchHash, memberKey, infohashV1, infohashV2) {
			if len(filesByHash[alias]) > 0 {
				files = filesByHash[alias]
				break
			}
		}
	}
	if len(files) == 0 {
		return nil, errors.New("added partial pool torrent returned no files")
	}
	return files, nil
}

func (s *partialPoolCoordinator) recordPartialPoolRecheckRequested(ctx context.Context, now time.Time, member *models.CrossSeedPartialPoolMember) bool {
	if s == nil || s.automationStore == nil || member == nil {
		return false
	}
	if !s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{Reason: new(models.PartialPoolReasonOf(models.PartialPoolReasonRecheckRequested))}) {
		return false
	}
	member.UpdatedAt = now
	log.Debug().
		Int64("poolID", member.PoolID).
		Int64("memberID", member.ID).
		Str("memberStatus", member.Status).
		Msg("Partial pool recheck request saved")
	return true
}

func (s *partialPoolCoordinator) recordPartialPoolRecheckObserved(ctx context.Context, now time.Time, member *models.CrossSeedPartialPoolMember) bool {
	if s == nil || s.automationStore == nil || member == nil {
		return false
	}
	if !s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{
		RecoveryAttempts: models.NullableInt64Update{Set: true},
		Reason:           new(models.PartialPoolReasonOf(models.PartialPoolReasonRecheckObserved)),
	}) {
		return false
	}
	member.UpdatedAt = now
	return true
}

func hashAliases(values ...string) []string {
	return hashStrings(parseHashes(values...))
}

func (s *partialPoolCoordinator) markPartialPoolMemberManual(ctx context.Context, member *models.CrossSeedPartialPoolMember, reason models.PartialPoolReason) bool {
	return s.markPartialPoolMemberManualWithPause(ctx, member, reason, false)
}

func (s *partialPoolCoordinator) markPartialPoolMemberManualWithPause(ctx context.Context, member *models.CrossSeedPartialPoolMember, reason models.PartialPoolReason, pending bool) bool {
	if s == nil || s.automationStore == nil || member == nil {
		return false
	}
	return s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusManual, models.PartialPoolMemberMutation{
		ReviewPausePending: &pending,
		ResumeAttempts:     models.NullableInt64Update{Set: true},
		RecoveryAttempts:   models.NullableInt64Update{Set: true},
		Reason:             new(reason.Trimmed()),
	})
}

type partialPoolTorrentInventory struct {
	loaded        bool
	authoritative bool
	byAlias       map[string]*qbt.Torrent
}

type partialPoolMemberSnapshot struct {
	activity           *partialPoolActivity
	torrent            qbt.Torrent
	files              qbt.TorrentFiles
	fileByIndex        map[int]qbt.TorrentFile
	stateRetryPending  bool
	reviewPauseHandled bool
	noLocalAccess      bool
}

func (s *Service) RunPartialPoolCoordinator(ctx context.Context) {
	s.partialPool.run(ctx)
}

func (s *partialPoolCoordinator) run(ctx context.Context) {
	if s == nil || s.automationStore == nil || s.syncManager == nil {
		return
	}

	startedAt := time.Now()
	pendingObservation, nextAdmission, retryFullScan := s.reconcilePartialPoolsScheduled(ctx, startedAt, partialPoolWake{}, true)
	nextActiveRecovery := startedAt.Add(partialPoolActiveRecoveryInterval)
	nextSettledAudit := startedAt.Add(partialPoolSettledAuditInterval)
	reconcileTimer := time.NewTimer(partialPoolNextCoordinatorDelay(time.Now(), nextActiveRecovery, nextAdmission, nextSettledAudit))
	defer reconcileTimer.Stop()
	observationTimer := time.NewTimer(partialPoolRecheckPollInterval)
	if !observationTimer.Stop() {
		<-observationTimer.C
	}
	defer observationTimer.Stop()
	var observationC <-chan time.Time
	scheduleObservation := func(pending bool) {
		if !observationTimer.Stop() {
			select {
			case <-observationTimer.C:
			default:
			}
		}
		observationC = nil
		if pending {
			observationTimer.Reset(partialPoolRecheckPollInterval)
			observationC = observationTimer.C
		}
	}

	scheduleObservation(pendingObservation)
	for {
		select {
		case <-ctx.Done():
			return
		case wake := <-s.partialPoolWake:
			now := time.Now()
			globalWake := wake.poolID <= 0 && (wake.instanceID <= 0 || wake.hash == "")
			scanAll := globalWake || retryFullScan || s.partialPoolFullScanPending.Swap(false)
			pending, wakeAdmission, retry := s.reconcilePartialPoolsScheduled(ctx, now, wake, scanAll)
			retryFullScan = retry
			if pending {
				scheduleObservation(true)
			}
			if !wakeAdmission.IsZero() && (nextAdmission.IsZero() || wakeAdmission.Before(nextAdmission)) {
				nextAdmission = wakeAdmission
			}
			resetPartialPoolCoordinatorTimer(reconcileTimer, time.Now(), nextActiveRecovery, nextAdmission, nextSettledAudit)
		case now := <-reconcileTimer.C:
			auditDue := !now.Before(nextSettledAudit)
			recoveryDue := !now.Before(nextActiveRecovery)
			scanAll := auditDue || retryFullScan || s.partialPoolFullScanPending.Swap(false)
			pending, admission, retry := s.reconcilePartialPoolsScheduled(ctx, now, partialPoolWake{}, scanAll)
			retryFullScan = retry
			scheduleObservation(pending)
			nextAdmission = admission
			if recoveryDue {
				nextActiveRecovery = now.Add(partialPoolActiveRecoveryInterval)
			}
			if auditDue {
				nextSettledAudit = now.Add(partialPoolSettledAuditInterval)
			}
			resetPartialPoolCoordinatorTimer(reconcileTimer, time.Now(), nextActiveRecovery, nextAdmission, nextSettledAudit)
		case now := <-observationC:
			observationC = nil
			scheduleObservation(s.observeRequestedPartialPoolRechecks(ctx, now))
		}
	}
}

func (s *partialPoolCoordinator) reconcilePartialPools(ctx context.Context, now time.Time, wake partialPoolWake) bool {
	globalWake := wake.poolID <= 0 && (wake.instanceID <= 0 || wake.hash == "")
	pending, _, _ := s.reconcilePartialPoolsScheduled(ctx, now, wake, globalWake)
	return pending
}

func (s *partialPoolCoordinator) reconcilePartialPoolsScheduled(ctx context.Context, now time.Time, wake partialPoolWake, scanAll bool) (bool, time.Time, bool) {
	if ctx.Err() != nil {
		return false, time.Time{}, false
	}
	var pools []*models.CrossSeedPartialPool
	retryFullScan := false
	if !scanAll && wake.instanceID > 0 && wake.hash != "" {
		pool, _, err := s.automationStore.ResolvePartialPoolMember(ctx, wake.instanceID, wake.hash)
		if err != nil && ctx.Err() == nil {
			log.Debug().Err(err).Int("instanceID", wake.instanceID).Msg("Partial pool completion wake did not resolve a member")
			retryFullScan = true
		} else if pool != nil {
			pools = []*models.CrossSeedPartialPool{pool}
		}
	} else if !scanAll && wake.poolID > 0 {
		if err := s.automationStore.SetPartialPoolStatus(ctx, wake.poolID, models.CrossSeedPartialPoolStatusActive); err != nil && ctx.Err() == nil {
			log.Warn().Err(err).Int64("poolID", wake.poolID).Msg("Failed to activate partial completion pool")
			retryFullScan = true
		} else {
			pool, err := s.automationStore.GetPartialPool(ctx, wake.poolID)
			if err != nil {
				if ctx.Err() == nil {
					log.Warn().Err(err).Int64("poolID", wake.poolID).Msg("Failed to load targeted partial completion pool")
					retryFullScan = true
				}
			} else {
				pools = []*models.CrossSeedPartialPool{pool}
			}
		}
	}
	if ctx.Err() != nil {
		return false, time.Time{}, false
	}

	settings, err := s.settings(ctx)
	if err != nil || settings == nil {
		if err != nil && ctx.Err() == nil {
			log.Warn().Err(err).Msg("Failed to load partial completion settings")
		}
		return false, time.Time{}, retryFullScan || scanAll
	}
	if scanAll || wake.instanceID <= 0 && wake.poolID <= 0 {
		if scanAll {
			pools, err = s.automationStore.ListPartialPoolsForReconciliation(ctx)
		} else {
			pools, err = s.automationStore.ListActivePartialPoolsForReconciliation(ctx)
		}
		if err != nil {
			if ctx.Err() == nil {
				log.Warn().Err(err).Msg("Failed to list partial completion pools")
			}
			return false, time.Time{}, retryFullScan || scanAll
		}
	}
	nextAdmission := partialPoolNextAdmissionDeadline(pools, now)
	if len(pools) == 0 {
		_ = s.automationStore.PruneEmptyPartialPools(ctx)
		return false, nextAdmission, retryFullScan
	}

	var activity *partialPoolActivity
	if settings.PooledPartialCompletionEnabled {
		activity = &partialPoolActivity{}
		defer activity.summary()
	}
	inventories := s.loadPartialPoolTorrentInventories(ctx, pools)
	pendingObservation := false
	keepPoolActive := func(pool *models.CrossSeedPartialPool) {
		if scanAll {
			retryFullScan = true
		}
		if pool.Status == models.CrossSeedPartialPoolStatusActive {
			return
		}
		err := s.automationStore.SetPartialPoolStatus(ctx, pool.ID, models.CrossSeedPartialPoolStatusActive)
		if err != nil {
			if ctx.Err() == nil {
				log.Warn().Err(err).Int64("poolID", pool.ID).Msg("Failed to retain partial completion pool recovery schedule")
				retryFullScan = true
			}
			return
		}
		pool.Status = models.CrossSeedPartialPoolStatusActive
	}
	for _, pool := range pools {
		if ctx.Err() != nil {
			return false, nextAdmission, false
		}
		if pool.Status != models.CrossSeedPartialPoolStatusActive {
			if err := s.automationStore.SetPartialPoolStatus(ctx, pool.ID, models.CrossSeedPartialPoolStatusActive); err != nil {
				if ctx.Err() == nil {
					log.Warn().Err(err).Int64("poolID", pool.ID).Msg("Failed to schedule partial completion pool before reconciliation")
					retryFullScan = true
				}
				continue
			}
			pool.Status = models.CrossSeedPartialPoolStatusActive
		}
		evidenceComplete := partialPoolInventoriesComplete(pool, inventories)
		localAccess, accessComplete := s.partialPoolMemberLocalAccess(ctx, pool)
		observed := s.observePartialPoolMembers(ctx, now, pool, inventories, localAccess)
		if len(observed) == 0 {
			if !evidenceComplete {
				keepPoolActive(pool)
			}
			pendingObservation = pendingObservation || partialPoolRecheckObservationPending(pool)
			continue
		}
		pool, err = s.automationStore.GetPartialPool(ctx, pool.ID)
		if err != nil {
			if scanAll && ctx.Err() == nil {
				retryFullScan = true
			}
			pendingObservation = pendingObservation || partialPoolRecheckObservationPending(pool)
			continue
		}
		evidenceComplete = partialPoolInventoriesComplete(pool, inventories)
		snapshots := make(map[int64]*partialPoolMemberSnapshot, len(pool.Members))
		for _, member := range pool.Members {
			local, decided := localAccess[member.ID]
			if !decided {
				continue
			}
			if torrent, ok := partialPoolInventoryTorrent(inventories[member.InstanceID], member); ok {
				snapshots[member.ID] = &partialPoolMemberSnapshot{torrent: *torrent, noLocalAccess: !local, activity: activity}
			}
		}

		checkAllFiles := settings.PooledPartialCompletionEnabled && evidenceComplete && accessComplete
		filesReady := s.refreshPartialPoolFiles(ctx, pool, snapshots, checkAllFiles)
		if !settings.PooledPartialCompletionEnabled {
			pending, disableErr := s.reconcileDisabledPartialPool(ctx, pool, snapshots)
			pending = pending || !filesReady
			pendingObservation = pendingObservation || pending
			if disableErr != nil && ctx.Err() == nil {
				log.Warn().Err(disableErr).Int64("poolID", pool.ID).Msg("Failed to stop disabled partial completion pool")
				retryFullScan = true
			}
			if pending || !evidenceComplete || !accessComplete {
				keepPoolActive(pool)
			} else {
				err := s.automationStore.SetPartialPoolStatus(ctx, pool.ID, models.CrossSeedPartialPoolStatusDormant)
				if err != nil {
					if ctx.Err() == nil {
						log.Warn().Err(err).Int64("poolID", pool.ID).Msg("Failed to persist disabled partial completion pool schedule")
						retryFullScan = true
					}
				} else {
					pool.Status = models.CrossSeedPartialPoolStatusDormant
				}
			}
			continue
		}

		if !checkAllFiles || !filesReady {
			s.pauseUnownedPartialPoolTransfers(ctx, pool, snapshots)
			keepPoolActive(pool)
			pendingObservation = pendingObservation || partialPoolRecheckObservationPending(pool)
			continue
		}
		if err := s.reconcilePartialPool(ctx, now, pool, snapshots, int64(max(settings.AutoResumeMaxDownloadMB, 0))<<20); err != nil && ctx.Err() == nil {
			log.Warn().Err(err).Int64("poolID", pool.ID).Msg("Failed to persist partial completion pool schedule")
			retryFullScan = true
		}
		pendingObservation = pendingObservation || partialPoolRecheckObservationPending(pool)
	}
	_ = s.automationStore.PruneEmptyPartialPools(ctx)
	return pendingObservation, nextAdmission, retryFullScan
}

func partialPoolInventoriesComplete(pool *models.CrossSeedPartialPool, inventories map[int]partialPoolTorrentInventory) bool {
	if pool == nil {
		return false
	}
	for _, member := range pool.Members {
		if member.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
			continue
		}
		if _, found := partialPoolInventoryTorrent(inventories[member.InstanceID], member); !found {
			return false
		}
	}
	return true
}

func partialPoolNextAdmissionDeadline(pools []*models.CrossSeedPartialPool, now time.Time) time.Time {
	var next time.Time
	for _, pool := range pools {
		var poolDeadline time.Time
		for _, member := range pool.Members {
			if member.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
				continue
			}
			deadline := member.CreatedAt.Add(partialPoolAdmissionHold)
			if deadline.After(poolDeadline) {
				poolDeadline = deadline
			}
		}
		if poolDeadline.After(now) && (next.IsZero() || poolDeadline.Before(next)) {
			next = poolDeadline
		}
	}
	return next
}

func partialPoolNextCoordinatorDelay(now, activeRecovery, admission, settledAudit time.Time) time.Duration {
	next := activeRecovery
	if !admission.IsZero() && admission.Before(next) {
		next = admission
	}
	if settledAudit.Before(next) {
		next = settledAudit
	}
	return max(next.Sub(now), 0)
}

func resetPartialPoolCoordinatorTimer(timer *time.Timer, now, activeRecovery, admission, settledAudit time.Time) {
	if !timer.Stop() {
		select {
		case <-timer.C:
		default:
		}
	}
	timer.Reset(partialPoolNextCoordinatorDelay(now, activeRecovery, admission, settledAudit))
}

func (s *partialPoolCoordinator) loadPartialPoolTorrentInventories(ctx context.Context, pools []*models.CrossSeedPartialPool) map[int]partialPoolTorrentInventory {
	instanceIDs := make(map[int]struct{})
	for _, pool := range pools {
		for _, member := range pool.Members {
			if member.Status != models.CrossSeedPartialPoolMemberStatusRemoved {
				instanceIDs[member.InstanceID] = struct{}{}
			}
		}
	}
	ids := make([]int, 0, len(instanceIDs))
	for id := range instanceIDs {
		ids = append(ids, id)
	}
	sort.Ints(ids)

	inventories := make(map[int]partialPoolTorrentInventory, len(ids))
	for _, instanceID := range ids {
		if ctx.Err() != nil {
			break
		}
		torrents, err := s.syncManager.TorrentRefs(ctx, instanceID, qbittorrent.TorrentRead{})
		if err != nil {
			continue
		}
		inventories[instanceID] = newPartialPoolTorrentInventory(torrents, false)
	}
	return inventories
}

func (s *partialPoolCoordinator) observeRequestedPartialPoolRechecks(ctx context.Context, now time.Time) bool {
	if ctx.Err() != nil {
		return false
	}
	members, err := s.automationStore.ListPartialPoolMembersAwaitingRecheckObservation(ctx)
	if err != nil {
		return false
	}
	targetsByInstance := make(map[int][]*models.CrossSeedPartialPoolMember)
	for _, member := range members {
		targetsByInstance[member.InstanceID] = append(targetsByInstance[member.InstanceID], member)
	}

	pending := false
	for instanceID, targets := range targetsByInstance {
		if ctx.Err() != nil {
			return false
		}
		hashes := make([]string, 0, len(targets)*3)
		for _, member := range targets {
			hashes = append(hashes, partialPoolMemberHashes(member)...)
		}
		hashes = hashAliases(hashes...)
		read := qbittorrent.TorrentRead{Hashes: infohash.ParseAll(hashes), Freshness: qbittorrent.TorrentsByAge(0)}
		torrents, fresh := s.forcePartialPoolTorrentSnapshot(ctx, instanceID, read)
		if !fresh {
			var loadErr error
			read.Freshness = qbittorrent.TorrentsCached()
			torrents, loadErr = s.syncManager.TorrentRefs(ctx, instanceID, read)
			if loadErr != nil {
				for _, member := range targets {
					if !s.expirePartialPoolRecheckObservation(ctx, now, member) {
						pending = true
					}
				}
				continue
			}
		}
		inventory := newPartialPoolTorrentInventory(torrents, fresh)
		missing := false
		for _, member := range targets {
			if _, found := partialPoolInventoryTorrent(inventory, member); !found {
				missing = true
				break
			}
		}
		if missing {
			if all, allErr := s.syncManager.TorrentRefs(ctx, instanceID, qbittorrent.TorrentRead{}); allErr == nil {
				inventory = newPartialPoolTorrentInventory(all, false)
			}
		}

		for _, member := range targets {
			torrent, found := partialPoolInventoryTorrent(inventory, member)
			if !found {
				if !s.expirePartialPoolRecheckObservation(ctx, now, member) {
					pending = true
				}
				continue
			}
			if partialPoolDataChecking(torrent.State) {
				if !s.recordPartialPoolRecheckObserved(ctx, now, member) {
					pending = true
				}
				continue
			}
			if !s.expirePartialPoolRecheckObservation(ctx, now, member) {
				pending = true
			}
		}
	}
	return pending
}

func (s *partialPoolCoordinator) forcePartialPoolTorrentSnapshot(ctx context.Context, instanceID int, read qbittorrent.TorrentRead) ([]*qbt.Torrent, bool) {
	if s == nil || s.syncManager == nil {
		return nil, false
	}
	syncCtx, cancel := context.WithTimeout(ctx, partialPoolRecheckPollSyncTimeout)
	defer cancel()
	torrents, err := s.syncManager.TorrentRefs(syncCtx, instanceID, read)
	return torrents, err == nil
}

func (s *partialPoolCoordinator) refreshPartialPoolTorrentStates(
	ctx context.Context,
	snapshots map[int64]*partialPoolMemberSnapshot,
	members ...*models.CrossSeedPartialPoolMember,
) bool {
	if ctx.Err() != nil || len(members) == 0 {
		return false
	}
	if s.partialPoolTorrentRefresher != nil {
		return s.partialPoolTorrentRefresher(ctx, snapshots, members...)
	}
	refreshedInstances := make(map[int]struct{}, len(members))
	for _, member := range members {
		if member == nil || snapshots[member.ID] == nil {
			return false
		}
		if _, refreshed := refreshedInstances[member.InstanceID]; refreshed {
			continue
		}
		var instanceMembers []*models.CrossSeedPartialPoolMember
		var hashes []string
		for _, candidate := range members {
			if candidate != nil && candidate.InstanceID == member.InstanceID {
				instanceMembers = append(instanceMembers, candidate)
				hashes = append(hashes, partialPoolMemberHashes(candidate)...)
			}
		}
		torrents, fresh := s.forcePartialPoolTorrentSnapshot(ctx, member.InstanceID, qbittorrent.TorrentRead{
			Hashes: infohash.ParseAll(hashAliases(hashes...)), Freshness: qbittorrent.TorrentsByAge(0),
		})
		if !fresh {
			return false
		}
		inventory := newPartialPoolTorrentInventory(torrents, true)
		for _, candidate := range instanceMembers {
			torrent, found := partialPoolInventoryTorrent(inventory, candidate)
			if !found {
				return false
			}
			snapshots[candidate.ID].torrent = *torrent
		}
		refreshedInstances[member.InstanceID] = struct{}{}
	}
	return true
}

func newPartialPoolTorrentInventory(torrents []*qbt.Torrent, authoritative bool) partialPoolTorrentInventory {
	inventory := partialPoolTorrentInventory{loaded: true, authoritative: authoritative, byAlias: make(map[string]*qbt.Torrent, len(torrents)*2)}
	for _, torrent := range torrents {
		for _, raw := range [...]string{torrent.Hash, torrent.InfohashV1, torrent.InfohashV2} {
			if hash := parseHash(raw); !hash.IsZero() {
				inventory.byAlias[hash.String()] = torrent
			}
		}
	}
	return inventory
}

func partialPoolRecheckObservationPending(pool *models.CrossSeedPartialPool) bool {
	if pool == nil {
		return false
	}
	return slices.ContainsFunc(pool.Members, (*models.CrossSeedPartialPoolMember).AwaitsRecheckStart)
}

func partialPoolInventoryTorrent(inventory partialPoolTorrentInventory, member *models.CrossSeedPartialPoolMember) (*qbt.Torrent, bool) {
	if !inventory.loaded || member == nil {
		return nil, false
	}
	for _, alias := range hashAliases(member.TorrentKey, member.InfoHashV1, member.InfoHashV2) {
		if torrent, ok := inventory.byAlias[alias]; ok {
			return torrent, true
		}
	}
	return nil, false
}

func (s *partialPoolCoordinator) observePartialPoolMembers(
	ctx context.Context,
	now time.Time,
	pool *models.CrossSeedPartialPool,
	inventories map[int]partialPoolTorrentInventory,
	localAccess map[int64]bool,
) map[int64]*qbt.Torrent {
	observed := make(map[int64]*qbt.Torrent, len(pool.Members))
	authoritativeLookupAttempted := make(map[int]bool)
	for _, member := range pool.Members {
		inventory := inventories[member.InstanceID]
		if !inventory.loaded {
			continue
		}
		torrent, found := partialPoolInventoryTorrent(inventory, member)
		if !found {
			if member.Status == models.CrossSeedPartialPoolMemberStatusVerifying &&
				member.Reason.Kind() == models.PartialPoolReasonRecheckPending &&
				now.Before(member.CreatedAt.Add(partialPoolRecheckGrace)) {
				continue
			}
			if !inventory.authoritative {
				if !authoritativeLookupAttempted[member.InstanceID] {
					authoritativeLookupAttempted[member.InstanceID] = true
					read := qbittorrent.TorrentRead{Freshness: qbittorrent.TorrentsFresh()}
					if torrents, fresh := s.forcePartialPoolTorrentSnapshot(ctx, member.InstanceID, read); fresh {
						inventory = newPartialPoolTorrentInventory(torrents, true)
						inventories[member.InstanceID] = inventory
					}
				}
				if !inventory.authoritative {
					continue
				}
				if torrent, found = partialPoolInventoryTorrent(inventory, member); found {
					observed[member.ID] = torrent
					continue
				}
			}
			local, decided := localAccess[member.ID]
			if !decided {
				continue
			}
			if local {
				if err := cleanupPartialPoolMemberReflinkStaging(pool, member); err != nil {
					log.Warn().Err(err).Int64("memberID", member.ID).Msg("Failed to clean partial pool reflink staging before member removal")
					continue
				}
			}
			if err := s.removePartialPoolMember(ctx, member, models.PartialPoolReasonFromText("torrent no longer exists in qBittorrent")); err != nil && ctx.Err() == nil {
				log.Warn().Err(err).Int64("memberID", member.ID).Msg("Failed to mark partial pool member removed")
			}
			continue
		}
		observed[member.ID] = torrent
	}
	return observed
}

func (s *partialPoolCoordinator) removePartialPoolMember(ctx context.Context, member *models.CrossSeedPartialPoolMember, reason models.PartialPoolReason) error {
	if err := s.automationStore.MarkPartialPoolMemberRemoved(ctx, member.PoolID, member.ID, member.CreatedAt, reason); err != nil {
		return err
	}
	member.Status = models.CrossSeedPartialPoolMemberStatusRemoved
	member.ReviewPausePending = false
	for _, file := range member.Files {
		s.deletePartialPoolCreated(file.ID)
	}
	return nil
}

func (s *partialPoolCoordinator) refreshPartialPoolFiles(
	ctx context.Context,
	pool *models.CrossSeedPartialPool,
	snapshots map[int64]*partialPoolMemberSnapshot,
	checkAllFiles bool,
) bool {
	type memberRequest struct {
		member *models.CrossSeedPartialPoolMember
		hash   string
		reason models.PartialPoolReason
	}
	complete := true
	requestsByInstance := make(map[int][]memberRequest)
	for _, member := range pool.Members {
		if member.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
			continue
		}
		var reason models.PartialPoolReason
		if member.Status == models.CrossSeedPartialPoolMemberStatusManual && member.ReviewPausePending {
			reason = member.Reason.Trimmed()
		}
		if !checkAllFiles && reason.Kind() == models.PartialPoolReasonNone {
			continue
		}
		snapshot := snapshots[member.ID]
		if snapshot == nil {
			complete = false
			continue
		}
		if reason.Kind() == models.PartialPoolReasonNone && !partialPoolRootsEqual(snapshot.torrent.SavePath, member.RootPath) {
			reason = models.PartialPoolReasonOf(models.PartialPoolReasonSavePathChanged)
		}
		if reason.Kind() != models.PartialPoolReasonNone && partialPoolReviewActionFor(reason, member, snapshot.torrent, nil) != checkWantedFiles {
			s.reviewPartialPoolMember(ctx, member, snapshot, reason, nil)
			if !checkAllFiles && snapshot.stateRetryPending {
				complete = false
			}
			continue
		}
		hash := snapshot.torrent.Hash
		if hash == "" {
			hash = member.TorrentKey
		}
		requestsByInstance[member.InstanceID] = append(requestsByInstance[member.InstanceID], memberRequest{member: member, hash: hash, reason: reason})
	}

	instanceIDs := make([]int, 0, len(requestsByInstance))
	for instanceID := range requestsByInstance {
		instanceIDs = append(instanceIDs, instanceID)
	}
	sort.Ints(instanceIDs)
	for _, instanceID := range instanceIDs {
		if ctx.Err() != nil {
			return false
		}
		requests := requestsByInstance[instanceID]
		hashes := make([]string, 0, len(requests))
		for _, request := range requests {
			hashes = append(hashes, request.hash)
		}
		filesByHash, err := s.syncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh()})
		if err != nil {
			complete = false
			continue
		}
		for _, request := range requests {
			files := filesByHash[request.hash]
			if len(files) == 0 {
				for _, alias := range hashAliases(request.member.TorrentKey, request.member.InfoHashV1, request.member.InfoHashV2) {
					if len(filesByHash[alias]) > 0 {
						files = filesByHash[alias]
						break
					}
				}
			}
			if len(files) == 0 {
				complete = false
				continue
			}
			snapshot := snapshots[request.member.ID]
			if request.reason.Kind() != models.PartialPoolReasonNone {
				s.reviewPartialPoolMember(ctx, request.member, snapshot, request.reason, files)
				if !checkAllFiles && snapshot.stateRetryPending {
					complete = false
				}
				continue
			}
			fileByIndex, valid := partialPoolCurrentFiles(request.member, files)
			if !valid {
				s.reviewPartialPoolMember(ctx, request.member, snapshot, models.PartialPoolReasonOf(models.PartialPoolReasonFileSelectionChanged), files)
				continue
			}
			snapshot.files = files
			snapshot.fileByIndex = fileByIndex
		}
	}
	return complete
}

func partialPoolRootsEqual(left, right string) bool {
	left = normalizePath(left)
	right = normalizePath(right)
	if os.PathSeparator == '\\' {
		return strings.EqualFold(left, right)
	}
	return left == right
}

func partialPoolCurrentFiles(member *models.CrossSeedPartialPoolMember, files qbt.TorrentFiles) (map[int]qbt.TorrentFile, bool) {
	if member == nil || len(files) != len(member.Files) {
		return nil, false
	}
	current := make(map[int]qbt.TorrentFile, len(files))
	for _, file := range files {
		if _, duplicate := current[file.Index]; duplicate {
			return nil, false
		}
		current[file.Index] = file
	}
	for _, file := range member.Files {
		currentFile, ok := current[file.FileIndex]
		if !ok || currentFile.Name != file.RelativePath || currentFile.Size != file.SizeBytes || (currentFile.Priority > 0) != file.WantedAtAdmission {
			return nil, false
		}
	}
	return current, true
}

func (s *partialPoolCoordinator) refreshPartialPoolMemberSnapshot(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) bool {
	if ctx.Err() != nil || member == nil || snapshot == nil {
		return false
	}
	hash := snapshot.torrent.Hash
	if hash == "" {
		hash = member.TorrentKey
	}
	filesByHash, err := s.syncManager.GetTorrentFilesBatch(ctx, member.InstanceID, []string{hash}, qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh()})
	if err != nil {
		return false
	}
	files := filesByHash[hash]
	if len(files) == 0 {
		for _, alias := range partialPoolMemberHashes(member) {
			if len(filesByHash[alias]) > 0 {
				files = filesByHash[alias]
				break
			}
		}
	}
	fileByIndex, valid := partialPoolCurrentFiles(member, files)
	if !valid {
		return false
	}
	snapshot.files = files
	snapshot.fileByIndex = fileByIndex
	return true
}

func (s *partialPoolCoordinator) refreshPartialPoolPropagationMembers(
	ctx context.Context,
	snapshots map[int64]*partialPoolMemberSnapshot,
	refreshed map[int64]bool,
	members ...*models.CrossSeedPartialPoolMember,
) bool {
	var pending []*models.CrossSeedPartialPoolMember
	complete := true
	for _, member := range members {
		if member == nil {
			return false
		}
		if succeeded, seen := refreshed[member.ID]; seen {
			complete = complete && succeeded
			continue
		}
		refreshed[member.ID] = false
		snapshot := snapshots[member.ID]
		if !s.refreshPartialPoolMemberSnapshot(ctx, member, snapshot) {
			complete = false
			continue
		}
		pending = append(pending, member)
	}
	if len(pending) == 0 {
		return complete
	}
	if !s.refreshPartialPoolTorrentStates(ctx, snapshots, pending...) {
		return false
	}
	for _, member := range pending {
		snapshot := snapshots[member.ID]
		if !partialPoolRootsEqual(snapshot.torrent.SavePath, member.RootPath) {
			snapshot.stateRetryPending = true
			complete = false
			continue
		}
		refreshed[member.ID] = true
	}
	return complete
}

func (s *partialPoolCoordinator) partialPoolCoordinatorEnabled(ctx context.Context) bool {
	settings, err := s.settings(ctx)
	return err == nil && settings != nil && settings.PooledPartialCompletionEnabled
}

func partialPoolTorrentComplete(torrent qbt.Torrent) bool {
	return torrent.State != qbt.TorrentStateError && torrent.State != qbt.TorrentStateMissingFiles && torrent.Progress >= 1 && torrent.AmountLeft <= 0
}

func partialPoolCompletionPublishable(member *models.CrossSeedPartialPoolMember) bool {
	if member == nil {
		return false
	}
	switch member.Status {
	case models.CrossSeedPartialPoolMemberStatusVerifying, models.CrossSeedPartialPoolMemberStatusRechecking:
		return false
	case models.CrossSeedPartialPoolMemberStatusManual:
		return member.Reason.Kind() == models.PartialPoolReasonNone
	default:
		return true
	}
}

func partialPoolInitialVerificationPending(member *models.CrossSeedPartialPoolMember) bool {
	return member != nil &&
		member.Status == models.CrossSeedPartialPoolMemberStatusVerifying &&
		member.Reason.Kind() == models.PartialPoolReasonRecheckPending
}

func partialPoolChecking(state qbt.TorrentState) bool {
	return partialPoolDataChecking(state) || state == qbt.TorrentStateCheckingResumeData
}

func partialPoolCheckingOrMoving(state qbt.TorrentState) bool {
	return state == qbt.TorrentStateMoving || partialPoolChecking(state)
}

func partialPoolDataChecking(state qbt.TorrentState) bool {
	return state == qbt.TorrentStateCheckingUp || state == qbt.TorrentStateCheckingDl
}

func partialPoolTransferCapable(state qbt.TorrentState) bool {
	return isDownloadingOrQueued(state)
}

func (s *partialPoolCoordinator) reconcileDisabledPartialPool(ctx context.Context, pool *models.CrossSeedPartialPool, snapshots map[int64]*partialPoolMemberSnapshot) (bool, error) {
	pending := false
	var firstErr error
	for _, member := range pool.Members {
		if member.AwaitsRecheckStart() {
			pending = true
		}
		if member.Status != models.CrossSeedPartialPoolMemberStatusAcquiring || !member.StartedByPool {
			continue
		}
		snapshot := snapshots[member.ID]
		if snapshot == nil {
			pending = true
			continue
		}
		if partialPoolChecking(snapshot.torrent.State) {
			pending = true
			continue
		}
		if partialPoolTorrentComplete(snapshot.torrent) {
			missing := int64(0)
			changed, err := s.automationStore.TransitionPartialPoolMember(ctx, member.ID, member.CreatedAt, []string{models.CrossSeedPartialPoolMemberStatusAcquiring}, models.CrossSeedPartialPoolMemberStatusComplete, models.PartialPoolMemberMutation{MissingBytes: &missing})
			if err != nil {
				if firstErr == nil {
					firstErr = fmt.Errorf("complete disabled partial pool member: %w", err)
				}
				pending = true
				continue
			}
			if !changed {
				pending = true
				continue
			}
			member.Status = models.CrossSeedPartialPoolMemberStatusComplete
			member.StartedByPool = false
			member.MissingBytes = 0
			continue
		}
		if isPausedOrStopped(snapshot.torrent.State) || snapshot.torrent.State == qbt.TorrentStateError || snapshot.torrent.State == qbt.TorrentStateMissingFiles {
			stopped := false
			changed, err := s.automationStore.TransitionPartialPoolMember(ctx, member.ID, member.CreatedAt, []string{models.CrossSeedPartialPoolMemberStatusAcquiring}, models.CrossSeedPartialPoolMemberStatusWaiting, models.PartialPoolMemberMutation{
				StartedByPool:       &stopped,
				LastDownloadedBytes: models.NullableInt64Update{Set: true},
				LastProgressAt:      models.NullableTimeUpdate{Set: true},
			})
			if err != nil {
				if firstErr == nil {
					firstErr = fmt.Errorf("release disabled partial pool downloader: %w", err)
				}
				pending = true
				continue
			}
			if !changed {
				pending = true
				continue
			}
			member.Status = models.CrossSeedPartialPoolMemberStatusWaiting
			member.StartedByPool = false
			member.LastDownloadedBytes = nil
			member.LastProgressAt = nil
			s.resetPartialPoolAcquiringFiles(ctx, member)
			continue
		}
		if ctx.Err() != nil {
			return pending, ctx.Err()
		}
		pending = true
		if err := s.pausePoolMember(ctx, member, snapshot, "pooling was turned off during a download"); err != nil && firstErr == nil {
			firstErr = fmt.Errorf("pause disabled partial pool downloader: %w", err)
		}
	}
	return pending, firstErr
}

func (s *partialPoolCoordinator) pauseUnownedPartialPoolTransfers(ctx context.Context, pool *models.CrossSeedPartialPool, snapshots map[int64]*partialPoolMemberSnapshot) bool {
	pending := false
	for _, member := range pool.Members {
		if member.Status == models.CrossSeedPartialPoolMemberStatusAcquiring ||
			member.Status == models.CrossSeedPartialPoolMemberStatusManual ||
			member.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
			continue
		}
		snapshot := snapshots[member.ID]
		if snapshot == nil || snapshot.reviewPauseHandled || !partialPoolTransferCapable(snapshot.torrent.State) {
			continue
		}
		pending = true
		snapshot.stateRetryPending = true
		if ctx.Err() != nil {
			continue
		}
		if err := s.pausePoolMember(ctx, member, snapshot, "torrent is downloading without a pool assignment"); err != nil {
			log.Warn().Err(err).Int64("poolID", pool.ID).Int64("memberID", member.ID).Msg("Failed to pause unowned partial pool transfer")
		}
	}
	return pending
}

func (s *partialPoolCoordinator) reconcilePartialPool(
	ctx context.Context,
	now time.Time,
	pool *models.CrossSeedPartialPool,
	snapshots map[int64]*partialPoolMemberSnapshot,
	budget int64,
) error {
	admissionWindowClosed := partialPoolAdmissionWindowClosed(pool, now)
	stateRetryPending := s.reconcilePartialPoolManualFiles(ctx, pool)
	stateRetryPending = s.pauseUnownedPartialPoolTransfers(ctx, pool, snapshots) || stateRetryPending
	for _, member := range pool.Members {
		if !partialPoolCompletionPublishable(member) {
			continue
		}
		if snapshot := snapshots[member.ID]; snapshot != nil && len(snapshot.files) > 0 && partialPoolTorrentComplete(snapshot.torrent) {
			s.publishPartialPoolCompletedFiles(ctx, member, snapshot)
		}
	}
	propagationRefresh := make(map[int64]bool)
	s.propagatePartialPoolFiles(ctx, now, pool, snapshots, admissionWindowClosed, propagationRefresh)

	for _, member := range pool.Members {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		snapshot := snapshots[member.ID]
		if snapshot == nil {
			continue
		}
		paused := snapshot.noLocalAccess && s.pausePartialPoolMemberWithoutLocalAccess(ctx, member, snapshot)
		if member.Status == models.CrossSeedPartialPoolMemberStatusManual && member.Reason.Kind() == models.PartialPoolReasonLinkAccessLost {
			s.markPartialPoolLinkWorkManual(ctx, member, snapshot)
		}
		if paused {
			continue
		}
		handled, retry := s.reconcilePartialPoolExceptionalState(ctx, now, member, snapshot)
		stateRetryPending = stateRetryPending || retry
		if handled {
			continue
		}
		if len(snapshot.files) == 0 {
			continue
		}
		switch member.Status {
		case models.CrossSeedPartialPoolMemberStatusVerifying:
			if partialPoolMemberHasPropagationWork(member) ||
				(admissionWindowClosed && s.partialPoolMemberHasPendingPropagationSource(ctx, pool, member, snapshot, snapshots, true)) {
				continue
			}
			if member.LeavesDownloadSlotFree() && !partialPoolDataChecking(snapshot.torrent.State) {
				continue
			}
			if !admissionWindowClosed && member.Reason.Kind() == models.PartialPoolReasonRecheckPending && !partialPoolDataChecking(snapshot.torrent.State) {
				continue
			}
			s.reconcilePartialPoolVerifying(ctx, now, pool, member, snapshot, budget)
		case models.CrossSeedPartialPoolMemberStatusRechecking:
			if partialPoolMemberHasPropagationWork(member) {
				continue
			}
			if !admissionWindowClosed && member.Reason.Kind() == models.PartialPoolReasonRecheckPending && !partialPoolDataChecking(snapshot.torrent.State) {
				continue
			}
			s.reconcilePartialPoolRechecking(ctx, now, pool, member, snapshot, budget)
		case models.CrossSeedPartialPoolMemberStatusAcquiring:
			s.reconcilePartialPoolAcquiring(ctx, now, member, snapshot, budget)
		case models.CrossSeedPartialPoolMemberStatusComplete:
			s.reconcilePartialPoolComplete(ctx, member, snapshot)
		case models.CrossSeedPartialPoolMemberStatusManual:
			if partialPoolCompletionPublishable(member) && partialPoolTorrentComplete(snapshot.torrent) {
				s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusComplete, models.PartialPoolMemberMutation{})
			}
		}
	}

	for _, member := range pool.Members {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if member.Status != models.CrossSeedPartialPoolMemberStatusWaiting && member.Status != models.CrossSeedPartialPoolMemberStatusBlocked {
			continue
		}
		snapshot := snapshots[member.ID]
		if snapshot == nil || len(snapshot.files) == 0 || partialPoolChecking(snapshot.torrent.State) || member.HasFileVerificationWork() {
			continue
		}
		s.reapplyPartialPoolGate(ctx, member, snapshot, budget)
	}

	s.propagatePartialPoolFiles(ctx, now, pool, snapshots, admissionWindowClosed, propagationRefresh)
	for _, snapshot := range snapshots {
		if snapshot != nil && snapshot.stateRetryPending {
			stateRetryPending = true
			break
		}
	}
	selectionPending := false
	if ctx.Err() == nil && !stateRetryPending {
		selectionPending = s.selectAndResumePartialPoolDownloader(ctx, now, pool, snapshots, budget)
	}

	status := models.CrossSeedPartialPoolStatusDormant
	if !partialPoolAdmissionReady(pool, now) || stateRetryPending || selectionPending {
		status = models.CrossSeedPartialPoolStatusActive
	} else {
		for _, member := range pool.Members {
			if member.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
				continue
			}
			cooldownPending := member.Status == models.CrossSeedPartialPoolMemberStatusWaiting && member.RetryAfter != nil
			snapshot := snapshots[member.ID]
			filesBusy := snapshot != nil && partialPoolCheckingOrMoving(snapshot.torrent.State)
			snapshotRetryPending := snapshot != nil && snapshot.stateRetryPending
			if member.Status == models.CrossSeedPartialPoolMemberStatusAcquiring || member.LeavesDownloadSlotFree() || member.HasFileVerificationWork() || cooldownPending || filesBusy || snapshotRetryPending || member.ReviewPausePending || member.Reason.Kind() == models.PartialPoolReasonSharingPause || partialPoolResumePending(member) || partialPoolRecoveryPending(member) {
				status = models.CrossSeedPartialPoolStatusActive
				break
			}
		}
	}
	changed, err := s.automationStore.SetPartialPoolStatusIfUnchanged(ctx, pool.ID, pool.UpdatedAt, status)
	if err != nil {
		return fmt.Errorf("persist partial pool scheduling state: %w", err)
	}
	if !changed {
		return nil
	}
	pool.Status = status
	return nil
}

func (s *partialPoolCoordinator) reconcilePartialPoolManualFiles(ctx context.Context, pool *models.CrossSeedPartialPool) bool {
	retryPending := false
	for _, member := range pool.Members {
		if member.Status == models.CrossSeedPartialPoolMemberStatusManual || member.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
			continue
		}
		for _, file := range member.Files {
			if file.Status != models.CrossSeedPartialPoolFileStatusManual {
				continue
			}
			reason := file.Reason.Trimmed()
			if reason.Kind() == models.PartialPoolReasonNone {
				reason = models.PartialPoolReasonFromText("partial pool file requires manual review")
			}
			if !s.markPartialPoolMemberManual(ctx, member, reason) {
				retryPending = true
			}
			break
		}
	}
	return retryPending
}

func (s *partialPoolCoordinator) reconcilePartialPoolExceptionalState(ctx context.Context, now time.Time, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) (bool, bool) {
	if member == nil || snapshot == nil || member.Status == models.CrossSeedPartialPoolMemberStatusManual || member.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
		return false, false
	}
	if snapshot.torrent.State == qbt.TorrentStateMissingFiles && member.Mode == models.CrossSeedPartialPoolModeHardlink {
		if member.Status == models.CrossSeedPartialPoolMemberStatusVerifying || member.Status == models.CrossSeedPartialPoolMemberStatusRechecking {
			return false, false
		}
		reason := models.PartialPoolReasonFromText("hardlink partial pool member entered missingFiles state")
		if member.Status == models.CrossSeedPartialPoolMemberStatusComplete {
			return true, !s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{Reason: &reason})
		}
		return true, !s.markPartialPoolMemberManual(ctx, member, reason)
	}
	if snapshot.torrent.State == qbt.TorrentStateMissingFiles &&
		member.Mode == models.CrossSeedPartialPoolModeReflink &&
		member.Status == models.CrossSeedPartialPoolMemberStatusComplete &&
		partialPoolResumePending(member) {
		s.requestPartialPoolResume(ctx, member)
		return true, false
	}

	attempts := int64(0)
	recovering := partialPoolRecoveryPending(member)
	if recovering {
		attempts = *member.RecoveryAttempts
	}
	if snapshot.torrent.State != qbt.TorrentStateError {
		if !recovering {
			return false, false
		}
		if partialPoolDataChecking(snapshot.torrent.State) {
			if member.Status != models.CrossSeedPartialPoolMemberStatusComplete {
				s.recordPartialPoolRecheckObserved(ctx, now, member)
			}
			return true, false
		}
		if snapshot.torrent.State == qbt.TorrentStateCheckingResumeData {
			return true, false
		}
		if now.Sub(member.UpdatedAt) < partialPoolRecheckGrace {
			return true, false
		}
		mutation := models.PartialPoolMemberMutation{
			RecoveryAttempts: models.NullableInt64Update{Set: true},
			Reason:           &models.PartialPoolReason{},
		}
		if member.Status == models.CrossSeedPartialPoolMemberStatusComplete {
			zero := int64(0)
			mutation.ResumeAttempts = models.NullableInt64Update{Set: true, Value: &zero}
		}
		s.transitionPartialPoolMember(ctx, member, member.Status, mutation)
		return false, false
	}
	if member.Status == models.CrossSeedPartialPoolMemberStatusComplete && !partialPoolResumePending(member) && !recovering {
		return false, false
	}
	if !s.partialPoolCoordinatorEnabled(ctx) {
		return true, false
	}
	if recovering && now.Sub(member.UpdatedAt) < partialPoolRecheckGrace {
		return true, false
	}
	if attempts >= int64(partialPoolRecoveryLimit) {
		s.finishPartialPoolRecoveryExhausted(ctx, member, models.PartialPoolReasonFromText(partialPoolRecoveryExhausted))
		return true, false
	}

	nextAttempt := attempts + 1
	if !s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{
		RecoveryAttempts: models.NullableInt64Update{Set: true, Value: &nextAttempt},
		Reason:           &models.PartialPoolReason{},
	}) {
		return true, true
	}
	member.UpdatedAt = now
	if err := s.recheckFailedPoolMember(ctx, member, snapshot); err != nil && nextAttempt >= int64(partialPoolRecoveryLimit) {
		s.finishPartialPoolRecoveryExhausted(ctx, member, models.PartialPoolReasonFromText(partialPoolRecoveryExhausted+": "+err.Error()))
	}
	return true, false
}

func (s *partialPoolCoordinator) finishPartialPoolRecoveryExhausted(ctx context.Context, member *models.CrossSeedPartialPoolMember, reason models.PartialPoolReason) {
	if member.Status == models.CrossSeedPartialPoolMemberStatusComplete {
		s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{
			ResumeAttempts:   models.NullableInt64Update{Set: true},
			RecoveryAttempts: models.NullableInt64Update{Set: true},
			Reason:           &reason,
		})
		return
	}
	s.markPartialPoolMemberManual(ctx, member, reason)
}

func (s *partialPoolCoordinator) reconcilePartialPoolVerifying(ctx context.Context, now time.Time, pool *models.CrossSeedPartialPool, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot, budget int64) {
	if !s.partialPoolRecheckSettled(ctx, now, member, snapshot) {
		return
	}

	if partialPoolTorrentComplete(snapshot.torrent) {
		s.publishPartialPoolCompletedFiles(ctx, member, snapshot)
		s.completeAndResumePartialPoolMember(ctx, member, snapshot)
		return
	}
	if !s.settlePartialPoolRecheckFiles(ctx, now, pool, member, snapshot) {
		return
	}
	status, reason := partialPoolPostRecheckVerdict(member, snapshot, budget, normalizerForService(nil))
	if status == models.CrossSeedPartialPoolMemberStatusManual {
		for _, file := range member.Files {
			if file.MaterializedAtAdd && snapshot.fileByIndex[file.FileIndex].Progress < 1 {
				s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusManual, models.PartialPoolFileMutation{Reason: partialPoolVerdictReason(status, reason)})
			}
		}
	}
	s.updatePartialPoolObservedFiles(ctx, member, snapshot, false)
	missing := max(snapshot.torrent.AmountLeft, 0)
	s.transitionPartialPoolMember(ctx, member, status, models.PartialPoolMemberMutation{MissingBytes: &missing, Reason: partialPoolVerdictReason(status, reason)})
}

func partialPoolVerdictReason(status, message string) *models.PartialPoolReason {
	if status == models.CrossSeedPartialPoolMemberStatusManual {
		return new(models.PartialPoolReasonFromText(message))
	}
	return &models.PartialPoolReason{}
}

func partialPoolPostRecheckVerdict(
	member *models.CrossSeedPartialPoolMember,
	snapshot *partialPoolMemberSnapshot,
	budget int64,
	normalizer *stringutils.Normalizer[string, string],
) (string, string) {
	if member == nil || snapshot == nil || len(snapshot.files) == 0 {
		return models.CrossSeedPartialPoolMemberStatusManual, "missing refreshed qBittorrent file evidence"
	}
	if member.Mode == models.CrossSeedPartialPoolModeHardlink {
		for _, file := range member.Files {
			if (file.MaterializedAtAdd || file.SourceFileID != nil) && snapshot.fileByIndex[file.FileIndex].Progress < 1 {
				return models.CrossSeedPartialPoolMemberStatusManual, "a hardlinked file failed verification"
			}
		}
	}
	if PolicyForSourceFiles(snapshot.files).DiscLayout {
		budget = 0
	}
	if !postRecheckBudgetSatisfied(snapshot.torrent, budget, snapshot.files, normalizer) {
		return models.CrossSeedPartialPoolMemberStatusBlocked, "post-recheck missing bytes exceed the auto-start budget"
	}
	return models.CrossSeedPartialPoolMemberStatusWaiting, ""
}

func (s *partialPoolCoordinator) reapplyPartialPoolGate(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot, budget int64) {
	status, reason := partialPoolPostRecheckVerdict(member, snapshot, budget, normalizerForService(nil))
	if partialPoolTorrentComplete(snapshot.torrent) {
		status = models.CrossSeedPartialPoolMemberStatusComplete
	}
	missing := max(snapshot.torrent.AmountLeft, 0)
	s.transitionPartialPoolMember(ctx, member, status, models.PartialPoolMemberMutation{MissingBytes: &missing, Reason: partialPoolVerdictReason(status, reason)})
}

func (s *partialPoolCoordinator) requestPartialPoolRecheck(ctx context.Context, now time.Time, member *models.CrossSeedPartialPoolMember) {
	if ctx.Err() != nil || member == nil || !s.partialPoolCoordinatorEnabled(ctx) {
		return
	}
	if !s.recordPartialPoolRecheckRequested(ctx, now, member) {
		return
	}
	err := s.syncManager.RecheckAdded(ctx, member.InstanceID, infohash.ParseAll(partialPoolMemberHashes(member)))
	if err != nil {
		s.markPartialPoolMemberManual(ctx, member, models.PartialPoolReasonFromText("recheck request failed: "+err.Error()))
		return
	}
	log.Debug().
		Int64("poolID", member.PoolID).
		Int64("memberID", member.ID).
		Str("memberStatus", member.Status).
		Msg("Partial pool recheck requested")
}

func (s *partialPoolCoordinator) expirePartialPoolRecheckObservation(ctx context.Context, now time.Time, member *models.CrossSeedPartialPoolMember) bool {
	if member == nil || now.Before(member.UpdatedAt.Add(partialPoolRecheckObserveTimeout)) {
		return false
	}
	return s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusManual, models.PartialPoolMemberMutation{Reason: new(models.PartialPoolReasonFromText(partialPoolRecheckUnobserved))})
}

func (s *partialPoolCoordinator) partialPoolRecheckSettled(ctx context.Context, now time.Time, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) bool {
	if member == nil || snapshot == nil {
		return false
	}
	if partialPoolDataChecking(snapshot.torrent.State) {
		if member.Reason.Kind() != models.PartialPoolReasonRecheckObserved {
			s.recordPartialPoolRecheckObserved(ctx, now, member)
		}
		return false
	}
	if snapshot.torrent.State == qbt.TorrentStateCheckingResumeData {
		if member.Reason.Kind() == models.PartialPoolReasonRecheckObserved {
			s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{Reason: new(models.PartialPoolReasonOf(models.PartialPoolReasonRecheckPending))})
		}
		return false
	}
	switch member.Reason.Kind() {
	case models.PartialPoolReasonRecheckPending:
		s.requestPartialPoolRecheck(ctx, now, member)
	case models.PartialPoolReasonRecheckRequested:
		s.expirePartialPoolRecheckObservation(ctx, now, member)
	case models.PartialPoolReasonRecheckObserved:
		return true
	case models.PartialPoolReasonNone, models.PartialPoolReasonOther,
		models.PartialPoolReasonSharingPause, models.PartialPoolReasonLimitPause,
		models.PartialPoolReasonModePause, models.PartialPoolReasonSafetyPause,
		models.PartialPoolReasonResumeAttemptsUsedUp, models.PartialPoolReasonLinkAccessLost,
		models.PartialPoolReasonSavePathChanged, models.PartialPoolReasonFileSelectionChanged:
		s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{Reason: new(models.PartialPoolReasonOf(models.PartialPoolReasonRecheckPending))})
	}
	return false
}

func partialPoolRecoveryPending(member *models.CrossSeedPartialPoolMember) bool {
	return member != nil && member.RecoveryAttempts != nil
}

func partialPoolResumePending(member *models.CrossSeedPartialPoolMember) bool {
	return member != nil && member.ResumeAttempts != nil
}

func (s *partialPoolCoordinator) requestPartialPoolResume(ctx context.Context, member *models.CrossSeedPartialPoolMember) bool {
	if ctx.Err() != nil || member == nil || !s.partialPoolCoordinatorEnabled(ctx) {
		return false
	}
	attempts := int64(0)
	if partialPoolResumePending(member) {
		attempts = *member.ResumeAttempts
	}
	if attempts >= int64(maxRecheckResumeAttempts) {
		s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{
			ResumeAttempts: models.NullableInt64Update{Set: true},
			Reason:         new(models.PartialPoolReasonOf(models.PartialPoolReasonResumeAttemptsUsedUp)),
		})
		return false
	}

	nextAttempt := attempts + 1
	if !s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{
		ResumeAttempts: models.NullableInt64Update{Set: true, Value: &nextAttempt},
		Reason:         &models.PartialPoolReason{},
	}) {
		return false
	}
	err := s.resumeAddedPoolMember(ctx, member)
	if err == nil {
		return true
	}
	if nextAttempt >= int64(maxRecheckResumeAttempts) {
		s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{
			ResumeAttempts: models.NullableInt64Update{Set: true},
			Reason:         new(models.PartialPoolResumeAttemptsUsedUp(err)),
		})
	}
	return false
}

func (s *partialPoolCoordinator) completeAndResumePartialPoolMember(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) {
	if member == nil || snapshot == nil {
		return
	}
	zero := int64(0)
	if !s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusComplete, models.PartialPoolMemberMutation{
		ResumeAttempts:   models.NullableInt64Update{Set: true, Value: &zero},
		RecoveryAttempts: models.NullableInt64Update{Set: true},
		Reason:           &models.PartialPoolReason{},
	}) {
		return
	}
	if isRecheckResumeConfirmed(snapshot.torrent.State) {
		s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{
			ResumeAttempts: models.NullableInt64Update{Set: true},
			Reason:         &models.PartialPoolReason{},
		})
		return
	}
	s.requestPartialPoolResume(ctx, member)
}

func (s *partialPoolCoordinator) reconcilePartialPoolComplete(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) {
	if !partialPoolResumePending(member) {
		return
	}
	if !partialPoolTorrentComplete(snapshot.torrent) {
		reason := models.PartialPoolReasonFromText("completed partial pool member lost verification before resume")
		s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{
			ResumeAttempts: models.NullableInt64Update{Set: true},
			Reason:         &reason,
		})
		return
	}
	if isRecheckResumeConfirmed(snapshot.torrent.State) {
		s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{
			ResumeAttempts: models.NullableInt64Update{Set: true},
			Reason:         &models.PartialPoolReason{},
		})
		return
	}
	if partialPoolChecking(snapshot.torrent.State) {
		return
	}
	if isPausedOrStopped(snapshot.torrent.State) {
		s.requestPartialPoolResume(ctx, member)
	}
}

func (s *partialPoolCoordinator) reconcilePartialPoolRechecking(
	ctx context.Context,
	now time.Time,
	pool *models.CrossSeedPartialPool,
	member *models.CrossSeedPartialPoolMember,
	snapshot *partialPoolMemberSnapshot,
	budget int64,
) {
	if !s.partialPoolRecheckSettled(ctx, now, member, snapshot) {
		return
	}
	if partialPoolTorrentComplete(snapshot.torrent) {
		s.publishPartialPoolCompletedFiles(ctx, member, snapshot)
		s.completeAndResumePartialPoolMember(ctx, member, snapshot)
		return
	}

	if !s.settlePartialPoolRecheckFiles(ctx, now, pool, member, snapshot) {
		return
	}

	status, reason := partialPoolPostRecheckVerdict(member, snapshot, budget, normalizerForService(nil))
	missing := max(snapshot.torrent.AmountLeft, 0)
	s.transitionPartialPoolMember(ctx, member, status, models.PartialPoolMemberMutation{MissingBytes: &missing, Reason: partialPoolVerdictReason(status, reason)})
}

func (s *partialPoolCoordinator) settlePartialPoolRecheckFiles(
	ctx context.Context,
	now time.Time,
	pool *models.CrossSeedPartialPool,
	member *models.CrossSeedPartialPoolMember,
	snapshot *partialPoolMemberSnapshot,
) bool {
	for _, file := range member.Files {
		if file.Status != models.CrossSeedPartialPoolFileStatusVerifying {
			continue
		}
		current := snapshot.fileByIndex[file.FileIndex]
		if current.Progress >= 1 {
			if !s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusVerified, models.PartialPoolFileMutation{}) {
				return false
			}
			s.deletePartialPoolCreated(file.ID)
			continue
		}
		if member.Mode == models.CrossSeedPartialPoolModeHardlink {
			var sourceMember *models.CrossSeedPartialPoolMember
			var sourceFile *models.CrossSeedPartialPoolMemberFile
			if file.SourceFileID != nil {
				sourceMember, sourceFile = partialPoolFileByID(pool, *file.SourceFileID)
			}
			rolledBack, retry := s.rollbackLivePartialPoolHardlink(ctx, file, pool)
			if retry {
				return false
			}
			if rolledBack {
				if sourceMember != nil && sourceFile != nil {
					s.rejectPartialPoolPropagationPair(sourceMember, sourceFile, member, file)
				}
				s.requestPartialPoolRecheck(ctx, now, member)
				return false
			}
			reason := models.PartialPoolReasonFromText("propagated hardlink failed verification; target ownership is not provable")
			s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusManual, models.PartialPoolFileMutation{Reason: &reason})
			s.markPartialPoolMemberManual(ctx, member, reason)
			return false
		}
		reason := models.PartialPoolReasonFromText("propagated reflink failed verification; retained clone requires download repair")
		if !s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusMissing, models.PartialPoolFileMutation{
			SourceFileID: models.NullableInt64Update{Set: true},
			Reason:       &reason,
		}) {
			return false
		}
	}
	return true
}

func (s *partialPoolCoordinator) rollbackLivePartialPoolHardlink(ctx context.Context, file *models.CrossSeedPartialPoolMemberFile, pool *models.CrossSeedPartialPool) (rolledBack, retry bool) {
	targetMember := partialPoolMemberForFile(pool, file)
	if targetMember == nil {
		return false, false
	}
	targetPath, err := partialPoolLocalPath(targetMember, file)
	if err != nil {
		return false, false
	}
	if ctx.Err() != nil {
		return false, true
	}
	s.partialPoolAdmissionMaterializationMu.Lock()
	defer s.partialPoolAdmissionMaterializationMu.Unlock()
	currentPool, err := s.automationStore.GetPartialPool(ctx, pool.ID)
	if err != nil || !partialPoolMemberFileAdmissionCurrent(currentPool, targetMember, file) {
		return false, true
	}
	targetMissing := false
	if _, err := os.Lstat(targetPath); os.IsNotExist(err) {
		targetMissing = true
	} else if err != nil {
		return false, false
	}

	if !targetMissing {
		created := s.loadPartialPoolCreated(file.ID)
		if created == nil || file.SourceFileID == nil {
			return false, false
		}
		sourcePath, retry := s.partialPoolRollbackSourcePath(ctx, pool, currentPool, file)
		if sourcePath == "" {
			return false, retry
		}
		if !partialPoolCreatedContains(created, targetPath) || !partialPoolSameFile(ctx, sourcePath, targetPath) {
			return false, false
		}
		if err := created.Rollback(); err != nil {
			if _, statErr := os.Lstat(targetPath); os.IsNotExist(statErr) {
				return false, true
			}
			return false, false
		}
	}
	changed, err := s.automationStore.TransitionPartialPoolHardlinkRollback(ctx, targetMember.ID, file.ID, targetMember.CreatedAt, file.CreatedAt, targetMember.Status)
	if err != nil || !changed {
		return false, true
	}
	file.Status = models.CrossSeedPartialPoolFileStatusMissing
	file.SourceFileID = nil
	targetMember.Reason = models.PartialPoolReasonOf(models.PartialPoolReasonRecheckPending)
	s.deletePartialPoolCreated(file.ID)
	return true, false
}

func (s *partialPoolCoordinator) partialPoolRollbackSourcePath(ctx context.Context, pool, current *models.CrossSeedPartialPool, target *models.CrossSeedPartialPoolMemberFile) (path string, retry bool) {
	member, file := partialPoolFileByID(pool, *target.SourceFileID)
	if !partialPoolMemberFileAdmissionCurrent(current, member, file) {
		removed, source, err := s.automationStore.GetRemovedPartialPoolHardlinkSource(ctx, pool.ID, target)
		if err != nil {
			return "", true
		}
		if removed == nil {
			return "", member != nil
		}
		if member != nil && (member.ID != removed.ID || !member.CreatedAt.Equal(removed.CreatedAt) || !file.CreatedAt.Equal(source.CreatedAt)) {
			return "", true
		}
		if !removed.Reason.AdmissionChanged() {
			return "", false
		}
		member, file = removed, source
	}
	sourcePath, err := partialPoolLocalPath(member, file)
	if err != nil {
		return "", false
	}
	return sourcePath, false
}

func (s *partialPoolCoordinator) loadPartialPoolCreated(fileID int64) *hardlinktree.Created {
	s.partialPoolCreatedMu.Lock()
	defer s.partialPoolCreatedMu.Unlock()
	return s.partialPoolCreated[fileID]
}

func (s *partialPoolCoordinator) storePartialPoolCreated(fileID int64, created *hardlinktree.Created) {
	s.partialPoolCreatedMu.Lock()
	defer s.partialPoolCreatedMu.Unlock()
	if s.partialPoolCreated == nil {
		s.partialPoolCreated = make(map[int64]*hardlinktree.Created)
	}
	s.partialPoolCreated[fileID] = created
}

func (s *partialPoolCoordinator) deletePartialPoolCreated(fileID int64) {
	s.partialPoolCreatedMu.Lock()
	defer s.partialPoolCreatedMu.Unlock()
	delete(s.partialPoolCreated, fileID)
}

func partialPoolCreatedContains(created *hardlinktree.Created, target string) bool {
	if created == nil {
		return false
	}
	return slices.Contains(created.Files, target)
}

func partialPoolSameFile(ctx context.Context, sourcePath, targetPath string) bool {
	files := localbackend.NewBackend()
	source, err := files.Lstat(ctx, sourcePath)
	if err != nil || !source.Mode.IsRegular() {
		return false
	}
	target, err := files.Lstat(ctx, targetPath)
	return err == nil && target.Mode.IsRegular() && fsops.SameFile(source.FileID, nil, target.FileID, nil)
}

func (s *partialPoolCoordinator) reconcilePartialPoolAcquiring(ctx context.Context, now time.Time, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot, budget int64) {
	s.updatePartialPoolObservedFiles(ctx, member, snapshot, true)
	missing := max(snapshot.torrent.AmountLeft, 0)
	if partialPoolChecking(snapshot.torrent.State) {
		s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusAcquiring, models.PartialPoolMemberMutation{
			MissingBytes:   &missing,
			LastProgressAt: models.NullableTimeUpdate{Set: true},
		})
		return
	}
	if partialPoolTorrentComplete(snapshot.torrent) {
		s.publishPartialPoolCompletedFiles(ctx, member, snapshot)
		s.completeAndResumePartialPoolMember(ctx, member, snapshot)
		return
	}
	if snapshot.torrent.State == qbt.TorrentStateMissingFiles {
		if member.Mode != models.CrossSeedPartialPoolModeReflink {
			s.markPartialPoolMemberManual(ctx, member, models.PartialPoolReasonFromText("hardlink downloader entered missingFiles state"))
			return
		}
		s.requestPartialPoolResume(ctx, member)
		if member.Reason.Kind() == models.PartialPoolReasonResumeAttemptsUsedUp {
			s.markPartialPoolMemberManual(ctx, member, member.Reason)
		}
		return
	}
	if isPausedOrStopped(snapshot.torrent.State) {
		switch member.Reason.Kind() {
		case models.PartialPoolReasonLimitPause:
			s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusWaiting, models.PartialPoolMemberMutation{StartedByPool: new(false), Reason: &models.PartialPoolReason{}})
			s.resetPartialPoolAcquiringFiles(ctx, member)
			return
		case models.PartialPoolReasonModePause:
			s.markPartialPoolMemberManual(ctx, member, models.PartialPoolReasonOf(models.PartialPoolReasonLinkAccessLost))
			return
		case models.PartialPoolReasonSafetyPause:
			s.markPartialPoolMemberManual(ctx, member, models.PartialPoolReasonFromText("a hardlinked file failed verification"))
			return
		case models.PartialPoolReasonNone, models.PartialPoolReasonOther,
			models.PartialPoolReasonRecheckPending, models.PartialPoolReasonRecheckRequested, models.PartialPoolReasonRecheckObserved,
			models.PartialPoolReasonSharingPause, models.PartialPoolReasonResumeAttemptsUsedUp, models.PartialPoolReasonLinkAccessLost,
			models.PartialPoolReasonSavePathChanged, models.PartialPoolReasonFileSelectionChanged:
		}
		if partialPoolResumePending(member) {
			s.requestPartialPoolResume(ctx, member)
			if member.Reason.Kind() == models.PartialPoolReasonResumeAttemptsUsedUp {
				s.markPartialPoolMemberManual(ctx, member, member.Reason)
			}
			return
		}
		status, _ := partialPoolPostRecheckVerdict(member, snapshot, budget, normalizerForService(nil))
		modeEnabled, modeErr := s.partialPoolMemberModeEnabled(ctx, member)
		if modeErr != nil {
			snapshot.stateRetryPending = true
			return
		}
		if status != models.CrossSeedPartialPoolMemberStatusWaiting || !modeEnabled {
			reason := partialPoolStopReason(status, modeEnabled)
			s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusAcquiring, models.PartialPoolMemberMutation{Reason: &reason})
			return
		}
		if member.LastDownloadedBytes == nil || snapshot.torrent.Downloaded != *member.LastDownloadedBytes {
			downloaded := snapshot.torrent.Downloaded
			s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusAcquiring, models.PartialPoolMemberMutation{
				MissingBytes:        &missing,
				LastDownloadedBytes: models.NullableInt64Update{Set: true, Value: &downloaded},
				LastProgressAt:      models.NullableTimeUpdate{Set: true, Value: &now},
			})
		}
		if partialPoolStalled(now, member.LastProgressAt) {
			retryAfter := now.Add(partialPoolCooldown)
			stopped := false
			if s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusWaiting, models.PartialPoolMemberMutation{
				MissingBytes:  &missing,
				StartedByPool: &stopped,
				RetryAfter:    models.NullableTimeUpdate{Set: true, Value: &retryAfter},
			}) {
				member.RetryAfter = &retryAfter
			}
			s.resetPartialPoolAcquiringFiles(ctx, member)
			return
		}
		if ctx.Err() != nil {
			return
		}
		s.requestPartialPoolResume(ctx, member)
		return
	}
	if partialPoolTransferCapable(snapshot.torrent.State) && partialPoolResumePending(member) {
		s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusAcquiring, models.PartialPoolMemberMutation{
			ResumeAttempts: models.NullableInt64Update{Set: true},
			Reason:         &models.PartialPoolReason{},
		})
	}
	status, _ := partialPoolPostRecheckVerdict(member, snapshot, budget, normalizerForService(nil))
	modeEnabled, modeErr := s.partialPoolMemberModeEnabled(ctx, member)
	if modeErr != nil {
		snapshot.stateRetryPending = true
		return
	}
	if status != models.CrossSeedPartialPoolMemberStatusWaiting || !modeEnabled {
		reason := partialPoolStopReason(status, modeEnabled)
		s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusAcquiring, models.PartialPoolMemberMutation{Reason: &reason})
		if ctx.Err() == nil {
			_ = s.pausePoolMember(ctx, member, snapshot, reason.LogText())
		}
		return
	}

	downloaded, progressedAt, update, stalled := partialPoolProgressDecision(now, snapshot.torrent.Downloaded, member.LastDownloadedBytes, member.LastProgressAt, partialPoolTransferCapable(snapshot.torrent.State))
	if update {
		s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusAcquiring, models.PartialPoolMemberMutation{
			MissingBytes:        &missing,
			LastDownloadedBytes: models.NullableInt64Update{Set: true, Value: &downloaded},
			LastProgressAt:      models.NullableTimeUpdate{Set: true, Value: &progressedAt},
		})
	}
	if !stalled || ctx.Err() != nil {
		return
	}
	if err := s.pausePoolMember(ctx, member, snapshot, "download stalled"); err != nil {
		s.markPartialPoolMemberManualWithPause(ctx, member, models.PartialPoolReasonFromText("stalled downloader could not be paused: "+err.Error()), true)
	}
}

func partialPoolStopReason(status string, modeEnabled bool) models.PartialPoolReason {
	if status == models.CrossSeedPartialPoolMemberStatusManual {
		return models.PartialPoolReasonOf(models.PartialPoolReasonSafetyPause)
	}
	if !modeEnabled {
		return models.PartialPoolReasonOf(models.PartialPoolReasonModePause)
	}
	return models.PartialPoolReasonOf(models.PartialPoolReasonLimitPause)
}

func partialPoolProgressDecision(
	now time.Time,
	currentDownloaded int64,
	lastDownloaded *int64,
	lastProgressAt *time.Time,
	transferCapable bool,
) (downloaded int64, progressedAt time.Time, update, stalled bool) {
	if !transferCapable {
		return 0, time.Time{}, false, false
	}
	if lastDownloaded == nil || lastProgressAt == nil || currentDownloaded != *lastDownloaded {
		return currentDownloaded, now, true, false
	}
	return currentDownloaded, *lastProgressAt, false, !now.Before(lastProgressAt.Add(partialPoolStallWindow))
}

func partialPoolStalled(now time.Time, lastProgressAt *time.Time) bool {
	return lastProgressAt != nil && !now.Before(lastProgressAt.Add(partialPoolStallWindow))
}

func (s *partialPoolCoordinator) updatePartialPoolObservedFiles(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot, acquiring bool) {
	for _, file := range member.Files {
		current := snapshot.fileByIndex[file.FileIndex]
		if current.Priority == 0 {
			continue
		}
		if current.Progress >= 1 {
			switch file.Status {
			case models.CrossSeedPartialPoolFileStatusPresent:
				s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusVerified, models.PartialPoolFileMutation{})
			case models.CrossSeedPartialPoolFileStatusMissing, models.CrossSeedPartialPoolFileStatusAcquiring:
				s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusAvailable, models.PartialPoolFileMutation{})
			}
		} else if acquiring && file.Status == models.CrossSeedPartialPoolFileStatusMissing {
			s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusAcquiring, models.PartialPoolFileMutation{Reason: &models.PartialPoolReason{}})
		}
	}
}

func (s *partialPoolCoordinator) resetPartialPoolAcquiringFiles(ctx context.Context, member *models.CrossSeedPartialPoolMember) {
	for _, file := range member.Files {
		if file.Status == models.CrossSeedPartialPoolFileStatusAcquiring {
			s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusMissing, models.PartialPoolFileMutation{})
		}
	}
}

func (s *partialPoolCoordinator) publishPartialPoolCompletedFiles(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) {
	for _, file := range member.Files {
		current := snapshot.fileByIndex[file.FileIndex]
		if current.Priority == 0 || current.Progress < 1 {
			continue
		}
		switch file.Status {
		case models.CrossSeedPartialPoolFileStatusPresent,
			models.CrossSeedPartialPoolFileStatusVerifying:
			if s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusVerified, models.PartialPoolFileMutation{}) {
				s.deletePartialPoolCreated(file.ID)
			}
		case models.CrossSeedPartialPoolFileStatusPropagating:
			if s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusVerifying, models.PartialPoolFileMutation{}) {
				if s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusVerified, models.PartialPoolFileMutation{}) {
					s.deletePartialPoolCreated(file.ID)
				}
			}
		case models.CrossSeedPartialPoolFileStatusMissing, models.CrossSeedPartialPoolFileStatusAcquiring:
			s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusAvailable, models.PartialPoolFileMutation{})
		}
	}
}

func (s *partialPoolCoordinator) propagatePartialPoolFiles(ctx context.Context, now time.Time, pool *models.CrossSeedPartialPool, snapshots map[int64]*partialPoolMemberSnapshot, admissionWindowClosed bool, refreshed map[int64]bool) {
	if !s.partialPoolCoordinatorEnabled(ctx) {
		return
	}
	for _, targetMember := range pool.Members {
		if snapshot := snapshots[targetMember.ID]; snapshot != nil && snapshot.noLocalAccess {
			continue
		}
		initialVerificationMember := admissionWindowClosed && targetMember.Status == models.CrossSeedPartialPoolMemberStatusVerifying
		if targetMember.Status != models.CrossSeedPartialPoolMemberStatusWaiting && targetMember.Status != models.CrossSeedPartialPoolMemberStatusBlocked && targetMember.Status != models.CrossSeedPartialPoolMemberStatusRechecking && !initialVerificationMember {
			continue
		}
		if partialPoolMemberHasPropagationWork(targetMember) && !s.preparePartialPoolRecheckForPropagation(ctx, now, targetMember, snapshots) {
			continue
		}
		targetSnapshot := snapshots[targetMember.ID]
		if targetSnapshot == nil || targetSnapshot.stateRetryPending || len(targetSnapshot.files) == 0 {
			continue
		}
		pendingPropagationSource := targetMember.Status != models.CrossSeedPartialPoolMemberStatusRechecking &&
			s.partialPoolMemberHasPendingPropagationSource(ctx, pool, targetMember, targetSnapshot, snapshots, initialVerificationMember)
		if pendingPropagationSource && !s.preparePartialPoolRecheckForPropagation(ctx, now, targetMember, snapshots) {
			continue
		}
		initialVerification := initialVerificationMember && partialPoolInitialVerificationPending(targetMember)
		if targetMember.Status == models.CrossSeedPartialPoolMemberStatusVerifying && !initialVerification {
			continue
		}
		if partialPoolChecking(targetSnapshot.torrent.State) {
			continue
		}
		missingFilesRecovery := targetSnapshot.torrent.State == qbt.TorrentStateMissingFiles &&
			(initialVerification || (targetMember.Mode == models.CrossSeedPartialPoolModeReflink && targetMember.HasFileVerificationWork()))
		if targetSnapshot.torrent.State == qbt.TorrentStateError ||
			(targetSnapshot.torrent.State == qbt.TorrentStateMissingFiles && !missingFilesRecovery) ||
			partialPoolRecoveryPending(targetMember) {
			continue
		}
		if !missingFilesRecovery && !isPausedOrStopped(targetSnapshot.torrent.State) {
			if targetMember.Reason.Kind() != models.PartialPoolReasonSharingPause {
				if !s.transitionPartialPoolMember(ctx, targetMember, targetMember.Status, models.PartialPoolMemberMutation{Reason: new(models.PartialPoolReasonOf(models.PartialPoolReasonSharingPause))}) {
					continue
				}
			}
			if ctx.Err() == nil {
				if err := s.pausePoolTarget(ctx, targetMember, targetSnapshot); err != nil {
					s.markPartialPoolMemberManualWithPause(ctx, targetMember, models.PartialPoolReasonFromText("propagation target could not be paused: "+err.Error()), true)
				}
			}
			continue
		}
		if targetMember.Reason.Kind() == models.PartialPoolReasonSharingPause {
			if !s.transitionPartialPoolMember(ctx, targetMember, targetMember.Status, models.PartialPoolMemberMutation{Reason: &models.PartialPoolReason{}}) {
				continue
			}
		}

		hasVerifying := false
		for _, targetFile := range targetMember.Files {
			if targetFile.Status == models.CrossSeedPartialPoolFileStatusPropagating {
				if s.finishPartialPoolPropagation(ctx, pool, targetMember, targetFile, snapshots, refreshed) {
					hasVerifying = true
				}
				if targetMember.Status == models.CrossSeedPartialPoolMemberStatusManual {
					break
				}
			}
			if targetFile.Status == models.CrossSeedPartialPoolFileStatusVerifying {
				hasVerifying = true
			}
		}
		if targetMember.Status == models.CrossSeedPartialPoolMemberStatusManual {
			continue
		}
		if targetMember.Status == models.CrossSeedPartialPoolMemberStatusRechecking {
			if hasVerifying && targetMember.Reason.Kind() != models.PartialPoolReasonRecheckPending && targetMember.Reason.Kind() != models.PartialPoolReasonRecheckRequested && targetMember.Reason.Kind() != models.PartialPoolReasonRecheckObserved {
				s.claimPartialPoolRecheck(ctx, targetMember)
			}
			continue
		}

		for _, targetFile := range targetMember.Files {
			if targetFile.Status != models.CrossSeedPartialPoolFileStatusMissing || targetFile.Reason.Kind() != models.PartialPoolReasonNone {
				continue
			}
			targetCurrent := targetSnapshot.fileByIndex[targetFile.FileIndex]
			if targetCurrent.Priority == 0 || targetFile.SizeBytes <= 0 {
				continue
			}
			if initialVerification {
				if !targetFile.WantedAtAdmission || targetFile.MaterializedAtAdd {
					continue
				}
			} else if targetCurrent.Progress > 0 {
				continue
			}
			sourceFile := s.selectPartialPoolSourceFile(ctx, pool, targetMember, targetFile, snapshots)
			if sourceFile == nil {
				continue
			}
			if !s.transitionPartialPoolFile(ctx, targetFile, models.CrossSeedPartialPoolFileStatusPropagating, models.PartialPoolFileMutation{
				SourceFileID: models.NullableInt64Update{Set: true, Value: &sourceFile.ID},
			}) {
				continue
			}
			log.Debug().
				Int64("poolID", pool.ID).
				Int64("targetMemberID", targetMember.ID).
				Int64("targetFileID", targetFile.ID).
				Int64("sourceMemberID", sourceFile.MemberID).
				Int64("sourceFileID", sourceFile.ID).
				Int64("sizeBytes", targetFile.SizeBytes).
				Str("mode", targetMember.Mode).
				Bool("initialVerification", initialVerification).
				Msg("Partial pool file propagation claimed")
			if s.finishPartialPoolPropagation(ctx, pool, targetMember, targetFile, snapshots, refreshed) {
				hasVerifying = true
			}
			if targetMember.Status == models.CrossSeedPartialPoolMemberStatusManual {
				break
			}
		}
		if targetMember.Status == models.CrossSeedPartialPoolMemberStatusManual {
			continue
		}
		pendingPropagationSource = s.partialPoolMemberHasPendingPropagationSource(ctx, pool, targetMember, targetSnapshot, snapshots, initialVerificationMember)
		if hasVerifying && !pendingPropagationSource {
			s.claimPartialPoolRecheck(ctx, targetMember)
		}
	}
}

func (s *partialPoolCoordinator) selectPartialPoolSourceFile(
	ctx context.Context,
	pool *models.CrossSeedPartialPool,
	targetMember *models.CrossSeedPartialPoolMember,
	targetFile *models.CrossSeedPartialPoolMemberFile,
	snapshots map[int64]*partialPoolMemberSnapshot,
) *models.CrossSeedPartialPoolMemberFile {
	for _, sourceMember := range pool.Members {
		if sourceMember.ID == targetMember.ID || sourceMember.Status == models.CrossSeedPartialPoolMemberStatusManual || sourceMember.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
			continue
		}
		sourceSnapshot := snapshots[sourceMember.ID]
		modeEnabled, modeErr := s.partialPoolMemberModeEnabled(ctx, sourceMember)
		if modeErr != nil {
			if targetSnapshot := snapshots[targetMember.ID]; targetSnapshot != nil {
				targetSnapshot.stateRetryPending = true
			}
			continue
		}
		if !modeEnabled {
			continue
		}
		if sourceSnapshot == nil || len(sourceSnapshot.files) == 0 ||
			partialPoolCheckingOrMoving(sourceSnapshot.torrent.State) ||
			sourceSnapshot.torrent.State == qbt.TorrentStateError ||
			sourceSnapshot.torrent.State == qbt.TorrentStateMissingFiles {
			continue
		}
		for _, sourceFile := range sourceMember.Files {
			if sourceFile.Status != models.CrossSeedPartialPoolFileStatusAvailable && sourceFile.Status != models.CrossSeedPartialPoolFileStatusVerified {
				continue
			}
			current := sourceSnapshot.fileByIndex[sourceFile.FileIndex]
			if current.Priority > 0 && current.Progress >= 1 &&
				partialPoolFilesPair(sourceMember, targetMember, sourceFile, targetFile) &&
				!s.partialPoolPropagationPairRejected(sourceMember, sourceFile, targetMember, targetFile) {
				return sourceFile
			}
		}
	}
	return nil
}

func partialPoolReflinkStagingPaths(targetPath string) (string, string) {
	digest := sha256.Sum256([]byte(filepath.Clean(targetPath)))
	root := filepath.Join(filepath.Dir(targetPath), fmt.Sprintf("%s%x", partialPoolReflinkStagingPrefix, digest[:16]))
	return root, filepath.Join(root, partialPoolReflinkStagingClone)
}

func partialPoolReflinkStagingOwnerPath(root string) string {
	return root + partialPoolReflinkStagingOwner
}

func partialPoolReflinkStagingRootOwned(root string) (bool, error) {
	ownerPath := partialPoolReflinkStagingOwnerPath(root)
	info, err := os.Lstat(ownerPath)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !info.Mode().IsRegular() {
		return false, errors.New("reflink staging ownership marker is invalid")
	}
	data, err := os.ReadFile(ownerPath)
	if err != nil {
		return false, err
	}
	if string(data) != partialPoolReflinkStagingOwnerData {
		return false, errors.New("reflink staging ownership marker is invalid")
	}
	return true, nil
}

func ensurePartialPoolReflinkStagingRoot(root string) error {
	if err := os.MkdirAll(filepath.Dir(root), 0o755); err != nil {
		return err
	}
	info, err := os.Lstat(root)
	rootMissing := os.IsNotExist(err)
	if err != nil && !rootMissing {
		return err
	}
	if !rootMissing && !info.IsDir() {
		return errors.New("reflink staging path is not a directory")
	}

	owned, err := partialPoolReflinkStagingRootOwned(root)
	if err != nil {
		return err
	}
	if !rootMissing {
		if !owned {
			return errors.New("pre-existing reflink staging directory is not owned by qui")
		}
		return nil
	}

	createdOwner := false
	if !owned {
		ownerPath := partialPoolReflinkStagingOwnerPath(root)
		marker, openErr := os.OpenFile(ownerPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if openErr != nil {
			return openErr
		}
		if _, writeErr := marker.WriteString(partialPoolReflinkStagingOwnerData); writeErr != nil {
			_ = marker.Close()
			_ = os.Remove(ownerPath)
			return writeErr
		}
		if syncErr := marker.Sync(); syncErr != nil {
			_ = marker.Close()
			_ = os.Remove(ownerPath)
			return syncErr
		}
		if closeErr := marker.Close(); closeErr != nil {
			_ = os.Remove(ownerPath)
			return closeErr
		}
		createdOwner = true
	}
	if err := os.Mkdir(root, 0o700); err != nil {
		if createdOwner {
			_ = os.Remove(partialPoolReflinkStagingOwnerPath(root))
		}
		return err
	}
	return nil
}

func cleanPartialPoolReflinkStagingRoot(root string, protectedPaths ...string) error {
	owned, err := partialPoolReflinkStagingRootOwned(root)
	if err != nil {
		return err
	}
	rootInfo, err := os.Lstat(root)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !rootInfo.IsDir() {
		if owned {
			return errors.New("owned reflink staging path is not a directory")
		}
		return nil
	}
	if !owned {
		return nil
	}

	entries, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	removable := make([]string, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		if name != partialPoolReflinkStagingClone &&
			!strings.HasPrefix(name, partialPoolReflinkProbeSource) &&
			!strings.HasPrefix(name, partialPoolReflinkProbeDestination) {
			return errors.New("reflink staging directory contains an unknown entry")
		}
		entryPath := filepath.Join(root, name)
		entryInfo, statErr := os.Lstat(entryPath)
		if statErr != nil {
			return statErr
		}
		if !entryInfo.Mode().IsRegular() {
			return errors.New("reflink staging entry is not a regular file")
		}
		for _, protectedPath := range protectedPaths {
			protectedInfo, protectedErr := os.Lstat(protectedPath)
			if os.IsNotExist(protectedErr) {
				continue
			}
			if protectedErr != nil {
				return protectedErr
			}
			if os.SameFile(entryInfo, protectedInfo) {
				return errors.New("reflink staging entry aliases a protected file")
			}
		}
		removable = append(removable, entryPath)
	}
	for _, entryPath := range removable {
		if err := os.Remove(entryPath); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

func releasePartialPoolReflinkStagingRoot(root string) error {
	owned, err := partialPoolReflinkStagingRootOwned(root)
	if err != nil {
		return err
	}
	if !owned {
		return nil
	}
	ownerPath := partialPoolReflinkStagingOwnerPath(root)
	info, err := os.Lstat(root)
	if os.IsNotExist(err) {
		return os.Remove(ownerPath)
	}
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return errors.New("owned reflink staging path is not a directory")
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	if len(entries) != 0 {
		return errors.New("owned reflink staging directory is not empty")
	}
	if err := os.Remove(root); err != nil {
		return err
	}
	return os.Remove(ownerPath)
}

func cleanupPartialPoolMemberReflinkStaging(pool *models.CrossSeedPartialPool, member *models.CrossSeedPartialPoolMember) error {
	if member == nil || member.Mode != models.CrossSeedPartialPoolModeReflink {
		return nil
	}
	for _, file := range member.Files {
		targetPath, err := partialPoolLocalPath(member, file)
		if errors.Is(err, hardlinktree.ErrUnstorableName) {
			continue
		}
		if err != nil {
			return fmt.Errorf("resolve staging target: %w", err)
		}
		protectedPaths := []string{targetPath}
		if file.SourceFileID != nil {
			if sourceMember, sourceFile := partialPoolFileByID(pool, *file.SourceFileID); sourceMember != nil && sourceFile != nil {
				sourcePath, sourceErr := partialPoolLocalPath(sourceMember, sourceFile)
				switch {
				case errors.Is(sourceErr, hardlinktree.ErrUnstorableName):
				case sourceErr != nil:
					return fmt.Errorf("resolve staging source: %w", sourceErr)
				default:
					protectedPaths = append(protectedPaths, sourcePath)
				}
			}
		}
		root, _ := partialPoolReflinkStagingPaths(targetPath)
		if err := cleanPartialPoolReflinkStagingRoot(root, protectedPaths...); err != nil {
			return err
		}
		if err := releasePartialPoolReflinkStagingRoot(root); err != nil {
			return err
		}
	}
	return nil
}

func (s *partialPoolCoordinator) finishPartialPoolPropagation(
	ctx context.Context,
	pool *models.CrossSeedPartialPool,
	targetMember *models.CrossSeedPartialPoolMember,
	targetFile *models.CrossSeedPartialPoolMemberFile,
	snapshots map[int64]*partialPoolMemberSnapshot,
	refreshed map[int64]bool,
) bool {
	if ctx.Err() != nil {
		return false
	}
	targetSnapshot := snapshots[targetMember.ID]
	resetRejectedPairClaim := func() {
		if !s.transitionPartialPoolFile(ctx, targetFile, models.CrossSeedPartialPoolFileStatusMissing, models.PartialPoolFileMutation{
			SourceFileID: models.NullableInt64Update{Set: true},
			Reason:       &models.PartialPoolReason{},
		}) && targetSnapshot != nil {
			targetSnapshot.stateRetryPending = true
		}
	}
	if targetFile.SourceFileID == nil {
		resetRejectedPairClaim()
		return false
	}
	markManualFor := func(failureCategory string, reason models.PartialPoolReason) {
		if !s.markPartialPoolPropagationManual(ctx, targetMember, targetFile, failureCategory, reason) && targetSnapshot != nil {
			targetSnapshot.stateRetryPending = true
		}
	}
	markManual := func(failureCategory, message string) {
		markManualFor(failureCategory, models.PartialPoolReasonFromText(message))
	}
	cleanupStagingBeforeManual := func() bool {
		if err := cleanupPartialPoolMemberReflinkStaging(pool, targetMember); err != nil {
			log.Warn().
				Err(err).
				Int64("poolID", targetMember.PoolID).
				Int64("memberID", targetMember.ID).
				Msg("Failed to clean partial pool reflink staging before manual propagation handling")
			if targetSnapshot != nil {
				targetSnapshot.stateRetryPending = true
			}
			return false
		}
		return true
	}
	sourceMember, sourceFile := partialPoolFileByID(pool, *targetFile.SourceFileID)
	if sourceMember == nil || sourceFile == nil {
		if !cleanupStagingBeforeManual() {
			return false
		}
		markManual("source_missing", "propagation source no longer exists")
		return false
	}
	if sourceMember.Status == models.CrossSeedPartialPoolMemberStatusManual ||
		sourceMember.Status == models.CrossSeedPartialPoolMemberStatusRemoved ||
		(sourceFile.Status != models.CrossSeedPartialPoolFileStatusAvailable && sourceFile.Status != models.CrossSeedPartialPoolFileStatusVerified) {
		if !cleanupStagingBeforeManual() {
			return false
		}
		markManual("source_unavailable", "persisted propagation source is no longer available")
		return false
	}
	if s.partialPoolPropagationPairRejected(sourceMember, sourceFile, targetMember, targetFile) {
		resetRejectedPairClaim()
		return false
	}
	sourceSnapshot := snapshots[sourceMember.ID]
	if sourceSnapshot == nil || targetSnapshot == nil || len(sourceSnapshot.files) == 0 || len(targetSnapshot.files) == 0 {
		return false
	}
	if !s.partialPoolCoordinatorEnabled(ctx) ||
		!s.refreshPartialPoolPropagationMembers(ctx, snapshots, refreshed, sourceMember, targetMember) {
		return false
	}
	sourceCurrent := sourceSnapshot.fileByIndex[sourceFile.FileIndex]
	targetCurrent := targetSnapshot.fileByIndex[targetFile.FileIndex]
	if sourceCurrent.Priority == 0 || targetCurrent.Priority == 0 {
		s.transitionPartialPoolFile(ctx, targetFile, models.CrossSeedPartialPoolFileStatusMissing, models.PartialPoolFileMutation{SourceFileID: models.NullableInt64Update{Set: true}})
		return false
	}
	targetState := targetSnapshot.torrent.State
	if partialPoolChecking(targetState) {
		return false
	}
	if targetState == qbt.TorrentStateError ||
		(targetState == qbt.TorrentStateMissingFiles && targetMember.Mode != models.CrossSeedPartialPoolModeReflink && !partialPoolInitialVerificationPending(targetMember)) ||
		(targetState != qbt.TorrentStateMissingFiles && !isPausedOrStopped(targetState)) {
		return false
	}
	if partialPoolCheckingOrMoving(sourceSnapshot.torrent.State) {
		return false
	}
	if sourceSnapshot.torrent.State == qbt.TorrentStateError || sourceSnapshot.torrent.State == qbt.TorrentStateMissingFiles || sourceCurrent.Progress < 1 {
		if !cleanupStagingBeforeManual() {
			return false
		}
		markManual("source_incomplete", "propagation source is no longer complete")
		return false
	}
	if !partialPoolFilesPair(sourceMember, targetMember, sourceFile, targetFile) {
		markManual("file_pair_changed", "persisted source and target no longer satisfy file pairing")
		return false
	}
	sourceModeEnabled, sourceModeErr := s.partialPoolMemberModeEnabled(ctx, sourceMember)
	if sourceModeErr != nil {
		targetSnapshot.stateRetryPending = true
		return false
	}
	targetModeEnabled, targetModeErr := s.partialPoolMemberModeEnabled(ctx, targetMember)
	if targetModeErr != nil {
		targetSnapshot.stateRetryPending = true
		return false
	}
	if !sourceModeEnabled || !targetModeEnabled {
		markManualFor("mode_disabled", models.PartialPoolReasonOf(models.PartialPoolReasonLinkAccessLost))
		return false
	}

	s.partialPoolAdmissionMaterializationMu.Lock()
	defer s.partialPoolAdmissionMaterializationMu.Unlock()
	currentPool, err := s.automationStore.GetPartialPool(ctx, pool.ID)
	if err != nil || !partialPoolPropagationAdmissionsCurrent(currentPool, sourceMember, sourceFile, targetMember, targetFile) {
		targetSnapshot.stateRetryPending = true
		return false
	}
	sourcePath, err := partialPoolLocalPath(sourceMember, sourceFile)
	if err != nil {
		markManual("unsafe_source_path", "unsafe source path: "+err.Error())
		return false
	}
	targetPath, err := partialPoolLocalPath(targetMember, targetFile)
	if err != nil {
		markManual("unsafe_target_path", "unsafe target path: "+err.Error())
		return false
	}
	sourceInfo, err := os.Lstat(sourcePath)
	if err != nil || !sourceInfo.Mode().IsRegular() || sourceInfo.Size() != sourceFile.SizeBytes {
		markManual("source_file_invalid", "propagation source is missing, moved, or has the wrong size")
		return false
	}
	log.Debug().
		Int64("poolID", targetMember.PoolID).
		Int64("targetMemberID", targetMember.ID).
		Int64("targetFileID", targetFile.ID).
		Int64("sourceMemberID", sourceMember.ID).
		Int64("sourceFileID", sourceFile.ID).
		Int64("sizeBytes", targetFile.SizeBytes).
		Str("mode", targetMember.Mode).
		Msg("Partial pool file propagation starting")

	replaceReflinkTarget := false
	if targetInfo, statErr := os.Lstat(targetPath); statErr == nil {
		if !targetInfo.Mode().IsRegular() {
			markManual("target_not_regular", "a non-regular target already exists")
			return false
		}
		if targetMember.Mode == models.CrossSeedPartialPoolModeHardlink {
			if !partialPoolSameFile(ctx, sourcePath, targetPath) {
				markManual("target_conflict", "a different target file already exists")
				return false
			}
			if !s.transitionPartialPoolFile(ctx, targetFile, models.CrossSeedPartialPoolFileStatusVerifying, models.PartialPoolFileMutation{}) {
				targetSnapshot.stateRetryPending = true
				return false
			}
			return true
		}
		if os.SameFile(sourceInfo, targetInfo) {
			markManual("source_target_alias", "reflink propagation target resolves to the source file")
			return false
		}
		if !targetFile.ReplaceableAtAdd {
			markManual("target_conflict", "a pre-existing target file cannot be replaced safely")
			return false
		}
		replaceReflinkTarget = true
	} else if !os.IsNotExist(statErr) {
		markManual("target_stat_failed", "target path could not be inspected: "+statErr.Error())
		return false
	}

	plan, err := hardlinktree.BuildSingleFilePlan(fsops.HostPaths, targetMember.RootPath, targetFile.RelativePath, sourcePath)
	if err != nil {
		markManual("plan_build_failed", err.Error())
		return false
	}
	if targetMember.Mode == models.CrossSeedPartialPoolModeReflink {
		stagingRoot, stagingPath := partialPoolReflinkStagingPaths(targetPath)
		if stagingErr := ensurePartialPoolReflinkStagingRoot(stagingRoot); stagingErr != nil {
			markManual("staging_prepare_failed", "reflink staging could not be prepared: "+stagingErr.Error())
			return false
		}
		if removeErr := cleanPartialPoolReflinkStagingRoot(stagingRoot, sourcePath, targetPath); removeErr != nil {
			markManual("staging_cleanup_failed", "stale reflink target could not be removed: "+removeErr.Error())
			return false
		}
		defer func() {
			_ = cleanPartialPoolReflinkStagingRoot(stagingRoot, sourcePath, targetPath)
			_ = releasePartialPoolReflinkStagingRoot(stagingRoot)
		}()
		plan.RootDir = stagingRoot
		if replaceReflinkTarget {
			plan.Files[0].TargetPath = stagingPath
		}
	}
	if ctx.Err() != nil {
		return false
	}
	var created *hardlinktree.Created
	if targetMember.Mode == models.CrossSeedPartialPoolModeHardlink {
		created, err = hardlinktree.Create(plan)
	} else if s.reflinkMaterializer != nil {
		materialized, materializeErr := s.reflinkMaterializer(ctx, plan.RootDir, plan)
		if materialized != nil {
			created = &hardlinktree.Created{Files: materialized.Files, Dirs: materialized.Dirs}
		}
		err = materializeErr
	} else {
		created, err = reflinktree.Create(plan)
	}
	if err != nil {
		if isCrossDeviceLinkError(err) {
			s.rejectPartialPoolPropagationPair(sourceMember, sourceFile, targetMember, targetFile)
			resetRejectedPairClaim()
			log.Debug().
				Int64("poolID", targetMember.PoolID).
				Int64("targetMemberID", targetMember.ID).
				Int64("targetFileID", targetFile.ID).
				Int64("sourceMemberID", sourceMember.ID).
				Int64("sourceFileID", sourceFile.ID).
				Str("mode", targetMember.Mode).
				Msg("Partial pool propagation pair rejected across filesystems")
			return false
		}
		markManual("materialization_failed", "file propagation failed: "+err.Error())
		return false
	}
	if replaceReflinkTarget {
		if err := os.Rename(plan.Files[0].TargetPath, targetPath); err != nil {
			if rollbackErr := created.Rollback(); rollbackErr != nil {
				err = errors.Join(err, fmt.Errorf("rollback temporary reflink: %w", rollbackErr))
			}
			markManual("target_replace_failed", "reflink target could not be replaced: "+err.Error())
			return false
		}
	}
	if targetMember.Mode == models.CrossSeedPartialPoolModeHardlink {
		s.storePartialPoolCreated(targetFile.ID, created)
	}
	if !s.transitionPartialPoolFile(ctx, targetFile, models.CrossSeedPartialPoolFileStatusVerifying, models.PartialPoolFileMutation{}) {
		if targetMember.Mode == models.CrossSeedPartialPoolModeReflink {
			if replaceReflinkTarget && created != nil {
				created.Files = []string{targetPath}
			}
			if rollbackErr := s.rollbackPartialPoolPropagation(created); rollbackErr != nil {
				markManual("materialization_rollback_failed", "reflink propagation rollback failed: "+rollbackErr.Error())
				return false
			}
		}
		targetSnapshot.stateRetryPending = true
		return false
	}
	log.Debug().
		Int64("poolID", targetMember.PoolID).
		Int64("targetMemberID", targetMember.ID).
		Int64("targetFileID", targetFile.ID).
		Int64("sourceMemberID", sourceMember.ID).
		Int64("sourceFileID", sourceFile.ID).
		Str("mode", targetMember.Mode).
		Msg("Partial pool file propagation completed")
	return true
}

func (s *partialPoolCoordinator) rollbackPartialPoolPropagation(created *hardlinktree.Created) error {
	if s.partialPoolPropagationRollback != nil {
		return s.partialPoolPropagationRollback(created)
	}
	return created.Rollback()
}

func partialPoolPropagationAdmissionsCurrent(
	pool *models.CrossSeedPartialPool,
	sourceMember *models.CrossSeedPartialPoolMember,
	sourceFile *models.CrossSeedPartialPoolMemberFile,
	targetMember *models.CrossSeedPartialPoolMember,
	targetFile *models.CrossSeedPartialPoolMemberFile,
) bool {
	return partialPoolMemberFileAdmissionCurrent(pool, sourceMember, sourceFile) &&
		partialPoolMemberFileAdmissionCurrent(pool, targetMember, targetFile)
}

func partialPoolMemberFileAdmissionCurrent(
	pool *models.CrossSeedPartialPool,
	member *models.CrossSeedPartialPoolMember,
	file *models.CrossSeedPartialPoolMemberFile,
) bool {
	if member == nil || file == nil {
		return false
	}
	currentMember, currentFile := partialPoolFileByID(pool, file.ID)
	return currentMember != nil && currentFile != nil &&
		currentMember.ID == member.ID && currentMember.CreatedAt.Equal(member.CreatedAt) &&
		currentFile.CreatedAt.Equal(file.CreatedAt)
}

func (s *partialPoolCoordinator) partialPoolMemberLocalAccess(ctx context.Context, pool *models.CrossSeedPartialPool) (access map[int64]bool, complete bool) {
	access = make(map[int64]bool, len(pool.Members))
	if s.instanceStore == nil {
		return access, false
	}
	byInstance := make(map[int]bool)
	failed := make(map[int]bool)
	complete = true
	for _, member := range pool.Members {
		if failed[member.InstanceID] {
			continue
		}
		local, known := byInstance[member.InstanceID]
		if !known {
			instance, err := s.instanceStore.Get(ctx, member.InstanceID)
			if err != nil || instance == nil {
				if ctx.Err() == nil {
					log.Debug().Err(err).Int64("poolID", pool.ID).Int("instanceID", member.InstanceID).Msg("Partial pool instance lookup failed")
				}
				failed[member.InstanceID] = true
				complete = false
				continue
			}
			local = models.FilesystemAccessMode(instance) == models.FilesystemModeLocal
			byInstance[member.InstanceID] = local
		}
		access[member.ID] = local
	}
	return access, complete
}

func (s *partialPoolCoordinator) pausePartialPoolMemberWithoutLocalAccess(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) bool {
	switch member.Status {
	case models.CrossSeedPartialPoolMemberStatusComplete, models.CrossSeedPartialPoolMemberStatusManual, models.CrossSeedPartialPoolMemberStatusRemoved:
		return false
	}
	s.reviewPartialPoolMember(ctx, member, snapshot, models.PartialPoolReasonOf(models.PartialPoolReasonLinkAccessLost), nil)
	return true
}

func (s *partialPoolCoordinator) markPartialPoolLinkWorkManual(ctx context.Context, member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) {
	for _, file := range member.Files {
		if file.Status != models.CrossSeedPartialPoolFileStatusPropagating && file.Status != models.CrossSeedPartialPoolFileStatusVerifying {
			continue
		}
		if !s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusManual, models.PartialPoolFileMutation{Reason: new(models.PartialPoolReasonOf(models.PartialPoolReasonLinkAccessLost))}) {
			snapshot.stateRetryPending = true
			continue
		}
		s.deletePartialPoolCreated(file.ID)
	}
}

func (s *partialPoolCoordinator) partialPoolMemberModeEnabled(ctx context.Context, member *models.CrossSeedPartialPoolMember) (bool, error) {
	if member == nil {
		return false, errors.New("partial pool member is required")
	}
	if s == nil || s.instanceStore == nil {
		return false, errors.New("partial pool instance store is unavailable")
	}
	instance, err := s.instanceStore.Get(ctx, member.InstanceID)
	if err != nil {
		return false, fmt.Errorf("load partial pool member instance %d: %w", member.InstanceID, err)
	}
	if instance == nil {
		return false, fmt.Errorf("load partial pool member instance %d: empty result", member.InstanceID)
	}
	if models.FilesystemAccessMode(instance) != models.FilesystemModeLocal {
		return false, nil
	}
	if member.Mode == models.CrossSeedPartialPoolModeHardlink {
		return instance.UseHardlinks, nil
	}
	return member.Mode == models.CrossSeedPartialPoolModeReflink && instance.UseReflinks, nil
}

func (s *partialPoolCoordinator) markPartialPoolPropagationManual(ctx context.Context, member *models.CrossSeedPartialPoolMember, file *models.CrossSeedPartialPoolMemberFile, failureCategory string, reason models.PartialPoolReason) bool {
	event := log.Debug().
		Int64("poolID", member.PoolID).
		Int64("memberID", member.ID).
		Int64("fileID", file.ID).
		Str("mode", member.Mode).
		Str("failureCategory", failureCategory)
	if file.SourceFileID != nil {
		event.Int64("sourceFileID", *file.SourceFileID)
	}
	event.Msg("Partial pool file propagation failed")
	s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusManual, models.PartialPoolFileMutation{Reason: &reason})
	s.deletePartialPoolCreated(file.ID)
	return s.markPartialPoolMemberManual(ctx, member, reason)
}

func (s *partialPoolCoordinator) preparePartialPoolRecheckForPropagation(
	ctx context.Context,
	now time.Time,
	member *models.CrossSeedPartialPoolMember,
	snapshots map[int64]*partialPoolMemberSnapshot,
) bool {
	if member == nil || (member.Reason.Kind() != models.PartialPoolReasonRecheckRequested && member.Reason.Kind() != models.PartialPoolReasonRecheckObserved) {
		return true
	}
	if !s.refreshPartialPoolTorrentStates(ctx, snapshots, member) {
		return false
	}
	targetState := snapshots[member.ID].torrent.State
	if member.Reason.Kind() == models.PartialPoolReasonRecheckRequested {
		if partialPoolDataChecking(targetState) {
			s.recordPartialPoolRecheckObserved(ctx, now, member)
			return false
		}
		return false
	}
	if partialPoolChecking(targetState) {
		return false
	}
	return s.invalidatePartialPoolRecheckForPropagation(ctx, member)
}

func (s *partialPoolCoordinator) invalidatePartialPoolRecheckForPropagation(ctx context.Context, member *models.CrossSeedPartialPoolMember) bool {
	if member == nil || member.Reason.Kind() != models.PartialPoolReasonRecheckObserved {
		return false
	}
	previousReason := member.Reason
	if !s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{Reason: new(models.PartialPoolReasonOf(models.PartialPoolReasonRecheckPending))}) {
		return false
	}
	log.Debug().
		Int64("poolID", member.PoolID).
		Int64("memberID", member.ID).
		Str("memberStatus", member.Status).
		Str("previousRecheckState", previousReason.LogText()).
		Msg("Partial pool recheck invalidated for pending file propagation")
	return true
}

func (s *partialPoolCoordinator) claimPartialPoolRecheck(ctx context.Context, member *models.CrossSeedPartialPoolMember) {
	if partialPoolMemberHasPropagationWork(member) {
		return
	}
	reason := models.PartialPoolReasonOf(models.PartialPoolReasonRecheckPending)
	switch member.Status {
	case models.CrossSeedPartialPoolMemberStatusVerifying:
		if member.Reason.Kind() != models.PartialPoolReasonRecheckPending {
			return
		}
	case models.CrossSeedPartialPoolMemberStatusWaiting, models.CrossSeedPartialPoolMemberStatusBlocked:
		if !s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusRechecking, models.PartialPoolMemberMutation{Reason: &reason}) {
			return
		}
	case models.CrossSeedPartialPoolMemberStatusRechecking:
		s.transitionPartialPoolMember(ctx, member, member.Status, models.PartialPoolMemberMutation{Reason: &reason})
	default:
		return
	}
	s.wake(partialPoolWake{poolID: member.PoolID})
}

type partialPoolSelection struct {
	member        *models.CrossSeedPartialPoolMember
	verified      bool
	reusableBytes int64
	unlocked      int
	amountLeft    int64
}

func (s *partialPoolCoordinator) selectPartialPoolDownloader(ctx context.Context, pool *models.CrossSeedPartialPool, snapshots map[int64]*partialPoolMemberSnapshot, now time.Time) *models.CrossSeedPartialPoolMember {
	if !partialPoolAdmissionReady(pool, now) {
		return nil
	}
	for _, member := range pool.Members {
		snapshot := snapshots[member.ID]
		if snapshot == nil {
			continue
		}
		if member.Status == models.CrossSeedPartialPoolMemberStatusAcquiring || (member.Status != models.CrossSeedPartialPoolMemberStatusComplete && partialPoolTransferCapable(snapshot.torrent.State)) {
			return nil
		}
	}

	var selections []partialPoolSelection
	for _, member := range pool.Members {
		if member.HasFileVerificationWork() {
			continue
		}
		deferredVerification := member.LeavesDownloadSlotFree()
		if (member.Status != models.CrossSeedPartialPoolMemberStatusWaiting && !deferredVerification) || !partialPoolCooldownReady(member, now) {
			continue
		}
		snapshot := snapshots[member.ID]
		if snapshot == nil || len(snapshot.files) == 0 {
			continue
		}
		recheckFromMissingFiles := deferredVerification && snapshot.torrent.State == qbt.TorrentStateMissingFiles
		if !recheckFromMissingFiles && !partialPoolMemberResumable(member, snapshot.torrent.State) {
			continue
		}
		missing := partialPoolMissingWantedFiles(member, snapshot)
		if len(missing) == 0 && !deferredVerification {
			continue
		}
		if deferredVerification {
			waitForPropagation := false
			for _, file := range missing {
				if s.partialPoolFileHasAvailableSource(ctx, pool, member, file, snapshots) {
					waitForPropagation = true
					break
				}
			}
			if waitForPropagation {
				continue
			}
		}
		selection := partialPoolSelection{member: member, verified: !deferredVerification, amountLeft: snapshot.torrent.AmountLeft}
		if deferredVerification {
			selection.amountLeft = member.MissingBytes
		}
		for _, file := range missing {
			if partialPoolFilePairsAnotherMissing(pool, member, file, snapshots) {
				selection.reusableBytes += file.SizeBytes
			}
		}
		for _, other := range pool.Members {
			if other.ID == member.ID || other.Status == models.CrossSeedPartialPoolMemberStatusManual || other.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
				continue
			}
			otherSnapshot := snapshots[other.ID]
			otherMissing := partialPoolMissingWantedFiles(other, otherSnapshot)
			if len(otherMissing) > 0 && partialPoolFilesUnlockMember(member, missing, other, otherMissing) {
				selection.unlocked++
			}
		}
		selections = append(selections, selection)
	}
	if len(selections) == 0 {
		return nil
	}
	sort.Slice(selections, func(i, j int) bool {
		a, b := selections[i], selections[j]
		if a.verified != b.verified {
			return a.verified
		}
		if a.reusableBytes != b.reusableBytes {
			return a.reusableBytes > b.reusableBytes
		}
		if a.unlocked != b.unlocked {
			return a.unlocked > b.unlocked
		}
		if a.amountLeft != b.amountLeft {
			return a.amountLeft < b.amountLeft
		}
		if a.member.InstanceID != b.member.InstanceID {
			return a.member.InstanceID < b.member.InstanceID
		}
		return strings.ToLower(a.member.TorrentKey) < strings.ToLower(b.member.TorrentKey)
	})
	return selections[0].member
}

func partialPoolAdmissionWindowClosed(pool *models.CrossSeedPartialPool, now time.Time) bool {
	if pool == nil {
		return false
	}
	for _, member := range pool.Members {
		if member.Status != models.CrossSeedPartialPoolMemberStatusRemoved && now.Before(member.CreatedAt.Add(partialPoolAdmissionHold)) {
			return false
		}
	}
	return true
}

func partialPoolAdmissionReady(pool *models.CrossSeedPartialPool, now time.Time) bool {
	if !partialPoolAdmissionWindowClosed(pool, now) {
		return false
	}
	for _, member := range pool.Members {
		if member.Status == models.CrossSeedPartialPoolMemberStatusRechecking ||
			(member.Status == models.CrossSeedPartialPoolMemberStatusVerifying && !member.LeavesDownloadSlotFree()) {
			return false
		}
	}
	return true
}

func partialPoolCooldownReady(member *models.CrossSeedPartialPoolMember, now time.Time) bool {
	return member != nil && (member.RetryAfter == nil || !now.Before(*member.RetryAfter))
}

func partialPoolMemberResumable(member *models.CrossSeedPartialPoolMember, state qbt.TorrentState) bool {
	return isPausedOrStopped(state) || member != nil && member.Mode == models.CrossSeedPartialPoolModeReflink && state == qbt.TorrentStateMissingFiles
}

func partialPoolMissingWantedFiles(member *models.CrossSeedPartialPoolMember, snapshot *partialPoolMemberSnapshot) []*models.CrossSeedPartialPoolMemberFile {
	if member == nil || snapshot == nil || len(snapshot.files) == 0 {
		return nil
	}
	var missing []*models.CrossSeedPartialPoolMemberFile
	deferredVerification := member.LeavesDownloadSlotFree()
	for _, file := range member.Files {
		current, ok := snapshot.fileByIndex[file.FileIndex]
		if !ok || current.Priority == 0 || file.Status == models.CrossSeedPartialPoolFileStatusManual {
			continue
		}
		if deferredVerification {
			if !file.WantedAtAdmission || file.MaterializedAtAdd || file.Status != models.CrossSeedPartialPoolFileStatusMissing {
				continue
			}
		} else if current.Progress >= 1 {
			continue
		}
		missing = append(missing, file)
	}
	return missing
}

func partialPoolFilePairsAnotherMissing(pool *models.CrossSeedPartialPool, member *models.CrossSeedPartialPoolMember, file *models.CrossSeedPartialPoolMemberFile, snapshots map[int64]*partialPoolMemberSnapshot) bool {
	for _, other := range pool.Members {
		if other.ID == member.ID || other.Status == models.CrossSeedPartialPoolMemberStatusManual || other.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
			continue
		}
		for _, otherFile := range partialPoolMissingWantedFiles(other, snapshots[other.ID]) {
			if partialPoolFilesPair(member, other, file, otherFile) {
				return true
			}
		}
	}
	return false
}

func (s *partialPoolCoordinator) partialPoolMemberHasPendingPropagationSource(
	ctx context.Context,
	pool *models.CrossSeedPartialPool,
	targetMember *models.CrossSeedPartialPoolMember,
	targetSnapshot *partialPoolMemberSnapshot,
	snapshots map[int64]*partialPoolMemberSnapshot,
	initialVerification bool,
) bool {
	if targetMember == nil || targetSnapshot == nil || len(targetSnapshot.files) == 0 {
		return false
	}
	for _, targetFile := range targetMember.Files {
		if targetFile.Status != models.CrossSeedPartialPoolFileStatusMissing || targetFile.Reason.Kind() != models.PartialPoolReasonNone || targetFile.SizeBytes <= 0 {
			continue
		}
		targetCurrent, ok := targetSnapshot.fileByIndex[targetFile.FileIndex]
		if !ok || targetCurrent.Priority == 0 {
			continue
		}
		if initialVerification {
			if !targetFile.WantedAtAdmission || targetFile.MaterializedAtAdd {
				continue
			}
		} else if targetCurrent.Progress > 0 {
			continue
		}
		if s.partialPoolFileHasAvailableSource(ctx, pool, targetMember, targetFile, snapshots) {
			return true
		}
	}
	return false
}

func (s *partialPoolCoordinator) partialPoolFileHasAvailableSource(ctx context.Context, pool *models.CrossSeedPartialPool, targetMember *models.CrossSeedPartialPoolMember, targetFile *models.CrossSeedPartialPoolMemberFile, snapshots map[int64]*partialPoolMemberSnapshot) bool {
	for _, sourceMember := range pool.Members {
		if sourceMember.ID == targetMember.ID || sourceMember.Status == models.CrossSeedPartialPoolMemberStatusManual || sourceMember.Status == models.CrossSeedPartialPoolMemberStatusRemoved {
			continue
		}
		sourceSnapshot := snapshots[sourceMember.ID]
		modeEnabled, modeErr := s.partialPoolMemberModeEnabled(ctx, sourceMember)
		if modeErr != nil {
			if targetSnapshot := snapshots[targetMember.ID]; targetSnapshot != nil {
				targetSnapshot.stateRetryPending = true
			}
			continue
		}
		if !modeEnabled {
			continue
		}
		if sourceSnapshot == nil || len(sourceSnapshot.files) == 0 || sourceSnapshot.torrent.State == qbt.TorrentStateError || sourceSnapshot.torrent.State == qbt.TorrentStateMissingFiles {
			continue
		}
		sourceBusy := partialPoolCheckingOrMoving(sourceSnapshot.torrent.State)
		for _, sourceFile := range sourceMember.Files {
			if sourceFile.Status != models.CrossSeedPartialPoolFileStatusAvailable && sourceFile.Status != models.CrossSeedPartialPoolFileStatusVerified {
				continue
			}
			current, ok := sourceSnapshot.fileByIndex[sourceFile.FileIndex]
			if !ok || current.Priority == 0 || (!sourceBusy && current.Progress < 1) {
				continue
			}
			if partialPoolFilesPair(sourceMember, targetMember, sourceFile, targetFile) &&
				!s.partialPoolPropagationPairRejected(sourceMember, sourceFile, targetMember, targetFile) {
				return true
			}
		}
	}
	return false
}

func partialPoolFilesUnlockMember(sourceMember *models.CrossSeedPartialPoolMember, sourceFiles []*models.CrossSeedPartialPoolMemberFile, targetMember *models.CrossSeedPartialPoolMember, targetFiles []*models.CrossSeedPartialPoolMemberFile) bool {
	for _, targetFile := range targetFiles {
		matched := false
		for _, sourceFile := range sourceFiles {
			if partialPoolFilesPair(sourceMember, targetMember, sourceFile, targetFile) {
				matched = true
				break
			}
		}
		if !matched {
			return false
		}
	}
	return len(targetFiles) > 0
}

func (s *partialPoolCoordinator) selectAndResumePartialPoolDownloader(ctx context.Context, now time.Time, pool *models.CrossSeedPartialPool, snapshots map[int64]*partialPoolMemberSnapshot, budget int64) bool {
	member := s.selectPartialPoolDownloader(ctx, pool, snapshots, now)
	for _, snapshot := range snapshots {
		if snapshot != nil && snapshot.stateRetryPending {
			return true
		}
	}
	if member == nil || ctx.Err() != nil {
		return false
	}
	snapshot := snapshots[member.ID]
	if member.LeavesDownloadSlotFree() {
		s.requestPartialPoolRecheck(ctx, now, member)
		return false
	}
	status, reason := partialPoolPostRecheckVerdict(member, snapshot, budget, normalizerForService(nil))
	if status != models.CrossSeedPartialPoolMemberStatusWaiting {
		if status != member.Status {
			if !s.transitionPartialPoolMember(ctx, member, status, models.PartialPoolMemberMutation{Reason: partialPoolVerdictReason(status, reason)}) {
				return true
			}
		}
		return false
	}
	modeEnabled, modeErr := s.partialPoolMemberModeEnabled(ctx, member)
	if modeErr != nil {
		return true
	}
	if !modeEnabled {
		return !s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusManual, models.PartialPoolMemberMutation{Reason: new(models.PartialPoolReasonOf(models.PartialPoolReasonLinkAccessLost))})
	}
	claimed, err := s.automationStore.ClaimPartialPoolDownloader(ctx, member.ID, snapshot.torrent.Downloaded, member.CreatedAt, now, now.Add(-partialPoolAdmissionHold))
	if err != nil {
		if ctx.Err() == nil {
			log.Warn().Err(err).Int64("poolID", pool.ID).Int64("memberID", member.ID).Msg("Failed to claim partial pool downloader")
		}
		return true
	}
	if !claimed {
		return true
	}
	log.Debug().
		Int64("poolID", pool.ID).
		Int64("memberID", member.ID).
		Int64("amountLeft", snapshot.torrent.AmountLeft).
		Int64("autoResumeBudgetBytes", budget).
		Msg("Partial pool downloader claimed")
	member.Status = models.CrossSeedPartialPoolMemberStatusAcquiring
	member.StartedByPool = true
	member.LastDownloadedBytes = &snapshot.torrent.Downloaded
	member.LastProgressAt = &now
	member.RetryAfter = nil
	member.Reason = models.PartialPoolReason{}
	settings, settingsErr := s.settings(ctx)
	if settingsErr != nil || settings == nil || !settings.PooledPartialCompletionEnabled || !s.refreshPartialPoolMemberSnapshot(ctx, member, snapshot) {
		s.releasePartialPoolDownloaderClaim(ctx, member, models.PartialPoolReasonFromText("pooled completion setting or current file evidence changed before resume"))
		return true
	}
	currentBudget := int64(max(settings.AutoResumeMaxDownloadMB, 0)) << 20
	status, reason = partialPoolPostRecheckVerdict(member, snapshot, currentBudget, normalizerForService(nil))
	if status != models.CrossSeedPartialPoolMemberStatusWaiting {
		if status == models.CrossSeedPartialPoolMemberStatusManual {
			if !s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusManual, models.PartialPoolMemberMutation{Reason: partialPoolVerdictReason(status, reason)}) {
				return true
			}
		} else {
			s.releasePartialPoolDownloaderClaim(ctx, member, models.PartialPoolReasonFromText(reason))
		}
		return false
	}
	modeEnabled, modeErr = s.partialPoolMemberModeEnabled(ctx, member)
	if modeErr != nil {
		log.Warn().Err(modeErr).Int64("poolID", pool.ID).Int64("memberID", member.ID).Msg("Failed to reload partial pool member mode before resume")
		s.releasePartialPoolDownloaderClaim(ctx, member, models.PartialPoolReasonFromText("instance metadata unavailable before resume"))
		return true
	}
	if !modeEnabled {
		return !s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusManual, models.PartialPoolMemberMutation{Reason: new(models.PartialPoolReasonOf(models.PartialPoolReasonLinkAccessLost))})
	}
	for _, file := range partialPoolMissingWantedFiles(member, snapshot) {
		if file.Status == models.CrossSeedPartialPoolFileStatusMissing {
			s.transitionPartialPoolFile(ctx, file, models.CrossSeedPartialPoolFileStatusAcquiring, models.PartialPoolFileMutation{Reason: &models.PartialPoolReason{}})
		}
	}
	if ctx.Err() != nil {
		return false
	}
	s.requestPartialPoolResume(ctx, member)
	if member.Reason.Kind() == models.PartialPoolReasonResumeAttemptsUsedUp {
		if !s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusManual, models.PartialPoolMemberMutation{Reason: new(member.Reason)}) {
			return true
		}
	}
	return false
}

func (s *partialPoolCoordinator) releasePartialPoolDownloaderClaim(ctx context.Context, member *models.CrossSeedPartialPoolMember, reason models.PartialPoolReason) {
	stopped := false
	s.transitionPartialPoolMember(ctx, member, models.CrossSeedPartialPoolMemberStatusWaiting, models.PartialPoolMemberMutation{StartedByPool: &stopped, Reason: &reason})
	s.resetPartialPoolAcquiringFiles(ctx, member)
}

func partialPoolMemberHashes(member *models.CrossSeedPartialPoolMember) []string {
	if member == nil {
		return nil
	}
	return hashAliases(member.TorrentKey, member.InfoHashV1, member.InfoHashV2)
}

func partialPoolMemberHasPropagationWork(member *models.CrossSeedPartialPoolMember) bool {
	if member == nil {
		return false
	}
	for _, file := range member.Files {
		if file.Status == models.CrossSeedPartialPoolFileStatusPropagating {
			return true
		}
	}
	return false
}

func partialPoolFileByID(pool *models.CrossSeedPartialPool, id int64) (*models.CrossSeedPartialPoolMember, *models.CrossSeedPartialPoolMemberFile) {
	if pool == nil {
		return nil, nil
	}
	for _, member := range pool.Members {
		for _, file := range member.Files {
			if file.ID == id {
				return member, file
			}
		}
	}
	return nil, nil
}

func partialPoolMemberForFile(pool *models.CrossSeedPartialPool, file *models.CrossSeedPartialPoolMemberFile) *models.CrossSeedPartialPoolMember {
	if pool == nil || file == nil {
		return nil
	}
	for _, member := range pool.Members {
		if member.ID == file.MemberID {
			return member
		}
	}
	return nil
}

func (s *partialPoolCoordinator) transitionPartialPoolMember(ctx context.Context, member *models.CrossSeedPartialPoolMember, status string, mutation models.PartialPoolMemberMutation) bool {
	if member == nil || ctx.Err() != nil {
		return false
	}
	changed, err := s.automationStore.TransitionPartialPoolMember(ctx, member.ID, member.CreatedAt, []string{member.Status}, status, mutation)
	if err != nil || !changed {
		return false
	}
	member.Status = status
	if status == models.CrossSeedPartialPoolMemberStatusManual || status == models.CrossSeedPartialPoolMemberStatusComplete || status == models.CrossSeedPartialPoolMemberStatusRemoved {
		member.StartedByPool = false
	}
	if mutation.MissingBytes != nil {
		member.MissingBytes = *mutation.MissingBytes
	}
	if mutation.StartedByPool != nil {
		member.StartedByPool = *mutation.StartedByPool
	}
	if mutation.LastDownloadedBytes.Set {
		member.LastDownloadedBytes = mutation.LastDownloadedBytes.Value
	}
	if mutation.LastProgressAt.Set {
		member.LastProgressAt = mutation.LastProgressAt.Value
	}
	if mutation.RetryAfter.Set {
		member.RetryAfter = mutation.RetryAfter.Value
	}
	if mutation.ReviewPausePending != nil {
		member.ReviewPausePending = *mutation.ReviewPausePending
	}
	if mutation.ResumeAttempts.Set {
		member.ResumeAttempts = mutation.ResumeAttempts.Value
	}
	if mutation.RecoveryAttempts.Set {
		member.RecoveryAttempts = mutation.RecoveryAttempts.Value
	}
	if mutation.Reason != nil {
		member.Reason = *mutation.Reason
	}
	return true
}

func (s *partialPoolCoordinator) transitionPartialPoolFile(ctx context.Context, file *models.CrossSeedPartialPoolMemberFile, status string, mutation models.PartialPoolFileMutation) bool {
	if file == nil || ctx.Err() != nil {
		return false
	}
	changed, err := s.automationStore.TransitionPartialPoolFile(ctx, file.ID, file.CreatedAt, []string{file.Status}, status, mutation)
	if err != nil || !changed {
		return false
	}
	file.Status = status
	if mutation.SourceFileID.Set {
		file.SourceFileID = mutation.SourceFileID.Value
	}
	if mutation.Reason != nil {
		file.Reason = *mutation.Reason
	}
	return true
}
