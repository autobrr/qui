// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/services/trackericons"
	"github.com/autobrr/qui/pkg/infohash"
)

type Sent struct {
	Accepted bool
	Only     []string
}

type filesStep uint8

const (
	filesKept filesStep = iota
	filesDrop
	filesDropWithNotice
	filesRenameNote
)

type trackerHealthStep uint8

const (
	trackerHealthKept trackerHealthStep = iota
	trackerHealthEdited
	trackerHealthStopped
)

type afterWrite struct {
	files         filesStep
	trackerHealth trackerHealthStep
	delete        bool
	preferences   bool
	trackers      bool
}

func (k ChangeKind) afterWrite() afterWrite {
	switch k {
	case ChangeDelete, ChangeDeleteWithFiles:
		return afterWrite{files: filesDropWithNotice, trackerHealth: trackerHealthEdited, delete: true}
	case ChangeSetLocation, ChangeFilePriority:
		return afterWrite{files: filesDrop}
	case ChangeRenameFile, ChangeRenameFolder:
		return afterWrite{files: filesRenameNote}
	case ChangeSetPreferences:
		return afterWrite{preferences: true}
	case ChangeTrackerEdit:
		return afterWrite{trackerHealth: trackerHealthEdited, trackers: true}
	case ChangeStop:
		return afterWrite{trackerHealth: trackerHealthStopped}
	case ChangeSetSavePath, ChangeSetDownloadPath, ChangeSetCategory, ChangeAutoTMMOn, ChangeAutoTMMOff,
		ChangeRenameTorrent, ChangeEditCategory, ChangeRemoveCategories:
		return afterWrite{}
	}
	return afterWrite{}
}

func (c Change) gated() bool {
	switch c.Kind {
	case ChangeTrackerEdit, ChangeStop:
		return false
	case ChangeSetPreferences:
		return c.DefaultPaths.set()
	default:
		return true
	}
}

type writeCall struct {
	check func(ctx context.Context, client *Client) (Change, error)
	send  func(ctx context.Context, client *Client) (Sent, error)
}

func (sm *SyncManager) write(ctx context.Context, instanceID int, change Change, actor Actor, call writeCall) error {
	if change.gated() {
		release, err := sm.passGate(ctx, instanceID, change, actor)
		if err != nil {
			return err
		}
		defer release()
	}
	client, err := sm.clientPool.GetClient(ctx, instanceID)
	if err != nil {
		return fmt.Errorf("failed to get client: %w", err)
	}
	if call.check != nil {
		if change, err = call.check(ctx, client); err != nil {
			return err
		}
	}
	return sm.runWrite(ctx, instanceID, change, actor, client, func(ctx context.Context) (Sent, error) {
		return call.send(ctx, client)
	})
}

func (sm *SyncManager) Write(ctx context.Context, instanceID int, change Change, actor Actor, send func(ctx context.Context) (Sent, error)) error {
	if change.gated() {
		release, err := sm.passGate(ctx, instanceID, change, actor)
		if err != nil {
			return err
		}
		defer release()
	}
	client, err := sm.clientPool.GetClientOffline(ctx, instanceID)
	if err != nil {
		client = nil
	}
	return sm.runWrite(ctx, instanceID, change, actor, client, send)
}

func (sm *SyncManager) runWrite(ctx context.Context, instanceID int, change Change, actor Actor, client *Client,
	send func(ctx context.Context) (Sent, error),
) error {
	steps := change.Kind.afterWrite()
	torrents := sm.changeTorrents(ctx, instanceID, change, steps)
	var folders FolderCleanupBatch
	if change.Kind.cleansFolders() {
		folders = sm.prepareFolderCleanup(ctx, instanceID, change, actor.Kind == ActorClientProxy)
	}
	if steps.delete {
		sm.noteDelete(instanceID, torrents.hashes, actor)
	}

	sent, err := sm.send(ctx, instanceID, change, torrents, steps.files, send)
	if err != nil || !sent.Accepted {
		return err
	}

	if sent.Only != nil {
		torrents = sm.changeTorrents(ctx, instanceID, change.On(sent.Only), steps)
	}
	queued := folders.Queue()
	if steps.trackers {
		sm.editTrackers(ctx, instanceID, client, change.Trackers, torrents.hashes)
	}
	switch steps.trackerHealth {
	case trackerHealthEdited:
		sm.clearTrackerHealthAndRefetch(context.WithoutCancel(ctx), instanceID, torrents.hashes)
	case trackerHealthStopped:
		sm.forgetTrackerHealth(context.WithoutCancel(ctx), instanceID, torrents.hashes, false)
	case trackerHealthKept:
	}
	if steps.delete {
		sm.removeHashFromAllTrackerMappings(instanceID, torrents.hashes)
	}
	sm.dropChangeFiles(ctx, instanceID, change, torrents, steps.files)
	if steps.preferences && client != nil {
		client.InvalidateAppPreferencesCache()
	}
	sm.followWrite(instanceID, change, actor, client, queued)
	return nil
}

func (sm *SyncManager) editTrackers(ctx context.Context, instanceID int, client *Client, urls TrackerURLs, hashes []string) {
	if len(hashes) == 0 {
		return
	}
	if client != nil {
		client.invalidateTrackerCache(hashes...)
	}
	sm.recordTrackerTransition(client, urls.Old, urls.New, hashes)
	sm.indexTrackerEditsAndAdditions(instanceID, urls, hashes)
	if len(urls.Removed) > 0 {
		sm.removeTrackerURLs(ctx, instanceID, client, urls.Removed, hashes)
	}
}

func (sm *SyncManager) indexTrackerEditsAndAdditions(instanceID int, urls TrackerURLs, hashes []string) {
	oldDomain, newDomain := sm.ExtractDomainFromURL(urls.Old), sm.ExtractDomainFromURL(urls.New)
	if knownDomain(newDomain) {
		trackericons.QueueFetch(newDomain, urls.New)
	}
	if knownDomain(oldDomain) || knownDomain(newDomain) {
		for _, hash := range hashes {
			sm.updateTrackerMappingForEdit(instanceID, hash, oldDomain, newDomain)
		}
	}
	for _, trackerURL := range urls.Added {
		trackerURL = strings.TrimSpace(trackerURL)
		if domain := sm.ExtractDomainFromURL(trackerURL); knownDomain(domain) {
			trackericons.QueueFetch(domain, trackerURL)
			for _, hash := range hashes {
				sm.addHashToTrackerMapping(instanceID, hash, domain)
			}
		}
	}
}

func (sm *SyncManager) removeTrackerURLs(ctx context.Context, instanceID int, client *Client, removed, hashes []string) {
	drop := make(map[string]map[string]struct{})
	for _, url := range removed {
		if domain := sm.ExtractDomainFromURL(url); knownDomain(domain) && drop[domain] == nil {
			drop[domain] = setOf(hashes)
		}
	}
	var pending, trackers map[string][]string
	if client != nil {
		pending = client.recordTrackerRemovals(removed, hashes)
		if owner := client.SyncOwner(); owner != nil {
			trackers = owner.GetTrackersUnchecked()
		}
	}
	for url, members := range trackers {
		domain := sm.ExtractDomainFromURL(url)
		targets := drop[domain]
		if len(targets) == 0 || slices.Contains(removed, url) {
			continue
		}
		for _, hash := range members {
			if len(hashes) == 1 && hash != hashes[0] {
				continue
			}
			if !slices.Contains(pending[hash], url) {
				delete(targets, hash)
				if len(targets) == 0 {
					delete(drop, domain)
					break
				}
			}
		}
	}
	if len(hashes) == 1 && client != nil && sm.clientPool != nil && len(drop) != 0 {
		sm.checkRemovedTrackerDomains(ctx, instanceID, hashes[0], drop)
		return
	}
	for domain, targets := range drop {
		for hash := range targets {
			sm.removeHashFromTrackerMapping(instanceID, hash, domain)
		}
	}
}

func (sm *SyncManager) beginTrackerRemovalCheck(instanceID int, hash string, drop map[string]map[string]struct{}) (*ValidatedTrackerMapping, uint64) {
	sm.validatedTrackerMu.Lock()
	defer sm.validatedTrackerMu.Unlock()
	mapping := sm.validatedTrackerMapping[instanceID]
	if mapping == nil {
		return nil, 0
	}
	if mapping.checks == nil {
		mapping.checks = make(map[trackerMembership]uint64)
	}
	mapping.nextCheck++
	for domain := range drop {
		mapping.checks[trackerMembership{hash, domain}] = mapping.nextCheck
	}
	return mapping, mapping.nextCheck
}

func (sm *SyncManager) checkRemovedTrackerDomains(ctx context.Context, instanceID int, hash string, drop map[string]map[string]struct{}) {
	mapping, check := sm.beginTrackerRemovalCheck(instanceID, hash, drop)
	readCtx, cancel := context.WithTimeout(ctx, bulkActionSyncRetryTimeout)
	defer cancel()
	rows, _ := sm.GetTorrentTrackers(readCtx, instanceID, hash)
	if mapping == nil {
		return
	}
	live := make(map[string]bool, len(rows))
	for _, row := range rows {
		live[sm.ExtractDomainFromURL(row.Url)] = true
	}

	sm.validatedTrackerMu.Lock()
	defer sm.validatedTrackerMu.Unlock()
	if sm.validatedTrackerMapping[instanceID] != mapping {
		return
	}
	for domain := range drop {
		if mapping.checks[trackerMembership{hash, domain}] != check {
			continue
		}
		sm.trackerMappingGen.Add(1)
		if live[domain] {
			mapping.add(hash, domain)
		} else {
			mapping.remove(hash, domain)
		}
	}
}

func (sm *SyncManager) clearTrackerHealthAndRefetch(ctx context.Context, instanceID int, hashes []string) {
	sm.forgetTrackerHealth(ctx, instanceID, hashes, true)
}

func (sm *SyncManager) recordTrackerTransition(client *Client, oldURL, newURL string, hashes []string) {
	if client == nil || len(hashes) == 0 {
		return
	}

	newDomain := sm.ExtractDomainFromURL(newURL)
	if newDomain != "" {
		client.removeTrackerExclusions(newDomain, hashes)
	}

	oldDomain := sm.ExtractDomainFromURL(oldURL)
	if oldDomain == "" {
		return
	}

	if oldDomain == newDomain {
		return
	}

	client.addTrackerExclusions(oldDomain, hashes)
}

func (sm *SyncManager) updateTrackerMappingForEdit(instanceID int, hash, oldDomain, newDomain string) {
	sm.validatedTrackerMu.Lock()
	defer sm.validatedTrackerMu.Unlock()

	sm.trackerMappingGen.Add(1)
	mapping := sm.validatedTrackerMapping[instanceID]
	if mapping == nil {
		return
	}

	if knownDomain(oldDomain) && oldDomain != newDomain {
		mapping.remove(hash, oldDomain)
	}
	if knownDomain(newDomain) {
		mapping.add(hash, newDomain)
	}
}

func (sm *SyncManager) addHashToTrackerMapping(instanceID int, hash, domain string) {
	sm.updateTrackerMappingForEdit(instanceID, hash, "", domain)
}

func (sm *SyncManager) removeHashFromTrackerMapping(instanceID int, hash, domain string) {
	sm.updateTrackerMappingForEdit(instanceID, hash, domain, "")
}

func knownDomain(domain string) bool {
	return domain != "" && domain != "Unknown"
}

func (sm *SyncManager) followWrite(instanceID int, change Change, actor Actor, client *Client, queued bool) {
	switch {
	case actor.Kind != ActorClientProxy:
		if client != nil {
			sm.syncAfterModification(instanceID, client, change.Kind.String())
		}
	case queued:
		sm.HintMainDataRefresh(instanceID, "proxy_folder_cleanup")
	}
}

type writeTorrents struct {
	hashes  []string
	aliases []string
}

func (t writeTorrents) files() []string {
	return append(slices.Clip(t.hashes), t.aliases...)
}

func (sm *SyncManager) changeTorrents(ctx context.Context, instanceID int, change Change, steps afterWrite) writeTorrents {
	if steps.files == filesKept && steps.trackerHealth == trackerHealthKept && !steps.delete {
		return writeTorrents{}
	}
	var index torrentIndex
	if _, owner, _, err := sm.readMainData(ctx, instanceID, mainDataReadCached); err == nil && owner != nil {
		index = snapshotIndex(owner.SnapshotUnchecked())
	}
	var found writeTorrents
	seen := make(map[string]struct{})
	add := func(list *[]string, hash string) {
		if _, dup := seen[hash]; hash != "" && !dup {
			seen[hash] = struct{}{}
			*list = append(*list, hash)
		}
	}
	addTorrent := func(t *qbt.Torrent) {
		add(&found.hashes, t.Hash)
		for _, raw := range [...]string{t.InfohashV1, t.InfohashV2} {
			if hash, err := infohash.Parse(raw); err == nil {
				add(&found.aliases, hash.String())
			}
		}
	}
	if change.All {
		if index != nil {
			for _, t := range index.Matching(func(*qbt.Torrent) bool { return true }) {
				addTorrent(t)
			}
		}
	} else {
		for _, hash := range change.Hashes {
			if index != nil {
				if t, ok := index.Torrent(hash); ok {
					addTorrent(t)
					add(&found.aliases, hash.String())
					continue
				}
			}
			add(&found.hashes, hash.String())
		}
	}
	return found
}

func (sm *SyncManager) send(ctx context.Context, instanceID int, change Change, torrents writeTorrents, files filesStep,
	send func(ctx context.Context) (Sent, error),
) (sent Sent, err error) {
	defer func() {
		sm.noteEdit(instanceID)
		if err != nil || !sent.Accepted {
			sm.dropChangeFiles(ctx, instanceID, change, torrents, files.afterFailure())
		}
	}()
	return send(ctx)
}

func (s filesStep) afterFailure() filesStep {
	if s == filesRenameNote {
		return filesDropWithNotice
	}
	return s
}

const filesDropWarnings = 10

func (sm *SyncManager) dropChangeFiles(ctx context.Context, instanceID int, change Change, torrents writeTorrents, step filesStep) {
	files := torrents.files()
	if step == filesKept || len(files) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), filesDropTimeout)
	defer cancel()
	var rename fileRename
	if step == filesRenameNote {
		rename = fileRename{change.Kind, change.OldPath, change.NewPath}
	}
	var err error
	if rename.oldPath == "" || len(torrents.aliases) == 0 {
		err = sm.dropCachedFiles(ctx, instanceID, files, rename)
	} else {
		err = errors.Join(sm.dropCachedFiles(ctx, instanceID, torrents.hashes, rename),
			sm.dropCachedFiles(ctx, instanceID, torrents.aliases, fileRename{}))
	}
	if step != filesDrop {
		for _, hash := range torrents.hashes {
			sm.notifyFilesChanged(instanceID, hash)
		}
	}
	if err == nil {
		return
	}
	for i, hash := range files {
		line := log.Trace()
		if i < filesDropWarnings {
			line = log.Warn()
		}
		line.Err(err).Int("instanceID", instanceID).Stringer("change", change.Kind).Str("hash", hash).
			Msg("Failed to drop the cached file list of a torrent after a write")
	}
	log.Warn().Err(err).Int("instanceID", instanceID).Stringer("change", change.Kind).
		Int("failed", len(files)).Int("torrents", len(files)).
		Msg("Failed to drop the cached file lists of a write")
}
