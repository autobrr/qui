// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/pkg/infohash"
)

var ErrInvalidCategoryName = errors.New("category name cannot contain newlines")

type Holds interface {
	HoldsAny(instanceID int) bool
	Hold(instanceID int, hash infohash.Hash, actor Actor) error
}

type TorrentChange string

const (
	TorrentChangeDelete TorrentChange = "delete"
	TorrentChangeMove   TorrentChange = "move"
	TorrentChangeRename TorrentChange = "rename"
)

type ShareEnder interface {
	SharesActive(instanceID int) bool
	EndShares(ctx context.Context, instanceID int, hashes []infohash.Hash, change TorrentChange)
}

type HeldError struct {
	Hashes []infohash.Hash
	Reason error
}

func (e *HeldError) Error() string { return e.Reason.Error() }

func (e *HeldError) Unwrap() error { return e.Reason }

type HoldCheckError struct {
	Err error
}

func (e *HoldCheckError) Error() string {
	return "check whether a Transfer or a Share holds the torrents: " + e.Err.Error()
}

func (e *HoldCheckError) Unwrap() error { return e.Err }

func (sm *SyncManager) SetHolds(holds Holds) {
	sm.holds.Store(&holds)
}

func (sm *SyncManager) SetShareEnder(ender ShareEnder) {
	sm.shareEnder.Store(&ender)
}

func (sm *SyncManager) gateParts() (Holds, ShareEnder) {
	var holds Holds
	var ender ShareEnder
	if loaded := sm.holds.Load(); loaded != nil {
		holds = *loaded
	}
	if loaded := sm.shareEnder.Load(); loaded != nil {
		ender = *loaded
	}
	return holds, ender
}

func (sm *SyncManager) CheckChange(ctx context.Context, instanceID int, change Change, actor Actor) error {
	_, err := sm.admit(ctx, instanceID, change, actor)
	return err
}

func (sm *SyncManager) HasHolds(instanceID int) bool {
	holds, _ := sm.gateParts()
	return holds != nil && holds.HoldsAny(instanceID)
}

func (sm *SyncManager) CheckHeld(ctx context.Context, instanceID int, requested []infohash.Hash, actor Actor) (heldErr, verifyErr error) {
	err := sm.CheckChange(ctx, instanceID, Change{Kind: ChangeSetLocation, Hashes: requested}, actor)
	if check, ok := errors.AsType[*HoldCheckError](err); ok {
		return nil, check.Err
	}
	return err, nil
}

func (sm *SyncManager) passGate(ctx context.Context, instanceID int, change Change, actor Actor) error {
	admitted, err := sm.admit(ctx, instanceID, change, actor)
	if err != nil {
		return err
	}
	sm.endShares(ctx, instanceID, change, admitted)
	return nil
}

type admitted struct {
	torrents  []*qbt.Torrent
	endShares bool
	unread    bool
}

func (sm *SyncManager) admit(ctx context.Context, instanceID int, change Change, actor Actor) (admitted, error) {
	holds, ender := sm.gateParts()
	checkHolds := holds != nil && holds.HoldsAny(instanceID)
	helperFiles := change.Kind == ChangeDeleteWithFiles && len(sm.helperKinds(instanceID)) > 0
	endShares := ender != nil && ender.SharesActive(instanceID)
	if !checkHolds && !helperFiles && !endShares {
		return admitted{}, nil
	}

	refuse := func(torrents []*qbt.Torrent, requested []infohash.Hash) error {
		var helpers *infohash.Set
		if helperFiles {
			helpers = infohash.NewSet()
			for raw := range sm.helperKinds(instanceID) {
				if hash, err := infohash.Parse(raw); err == nil {
					helpers.Add(hash)
				}
			}
		}
		return heldIn(change, torrents, requested, func(hash infohash.Hash) error {
			if helpers != nil && helpers.Has(hash) {
				return fmt.Errorf("%w: %s", ErrHelperTorrentFiles, hash)
			}
			if checkHolds {
				return holds.Hold(instanceID, hash, actor)
			}
			return nil
		})
	}
	if err := refuse(nil, change.Hashes); err != nil {
		return admitted{}, err
	}
	torrents, err := sm.namedTorrents(ctx, instanceID, change, endShares)
	if err != nil {
		if checkHolds || helperFiles || (!change.All && len(change.Hashes) == 0) {
			return admitted{}, &HoldCheckError{Err: err}
		}
		log.Debug().Err(err).Int("instanceID", instanceID).Str("change", change.Kind.String()).
			Msg("No torrent list to tell which Shares a change can move; ending the Shares of the named torrents")
		return admitted{endShares: true, unread: true}, nil
	}
	if err := refuse(torrents, nil); err != nil {
		return admitted{}, err
	}
	return admitted{torrents: torrents, endShares: endShares}, nil
}

func (sm *SyncManager) namedTorrents(ctx context.Context, instanceID int, change Change, readFresh bool) ([]*qbt.Torrent, error) {
	filter := TorrentRefFilter{WithHelperTorrents: true}
	if change.All || len(change.Hashes) == 0 {
		switch {
		case change.All:
		case change.Kind == ChangeEditCategory && change.EditedCategory != "":
		case change.Kind == ChangeRemoveCategories && len(change.Categories) > 0:
		default:
			return nil, nil
		}
		return sm.GetTorrentRefsFresh(ctx, instanceID, filter)
	}
	filter.Hashes = change.Hashes
	if readFresh {
		return sm.GetTorrentRefsFresh(ctx, instanceID, filter)
	}
	cached, err := sm.GetTorrentRefs(ctx, instanceID, filter)
	if err == nil {
		found := TorrentHashes(cached)
		filter.Hashes = slices.DeleteFunc(slices.Clone(change.Hashes), found.Has)
		if len(filter.Hashes) == 0 {
			return cached, nil
		}
	}
	fresh, err := sm.GetTorrentRefsFresh(ctx, instanceID, filter)
	if err != nil {
		return nil, err
	}
	return append(cached, fresh...), nil
}

func heldIn(change Change, torrents []*qbt.Torrent, requested []infohash.Hash, hold func(infohash.Hash) error) error {
	held := infohash.NewSet()
	var reason error
	check := func(forms []infohash.Hash) {
		for _, hash := range forms {
			if err := hold(hash); err != nil {
				if reason == nil {
					reason = err
				}
				for _, form := range forms {
					held.Add(form)
				}
				return
			}
		}
	}
	for _, t := range torrents {
		if change.holdCounts(t) {
			var forms [3]infohash.Hash
			check(hashForms(t, forms[:0]))
		}
	}
	for _, hash := range requested {
		check([]infohash.Hash{hash})
	}
	if reason == nil {
		return nil
	}
	return &HeldError{Hashes: held.Hashes(), Reason: reason}
}

func hashForms(t *qbt.Torrent, forms []infohash.Hash) []infohash.Hash {
	for _, raw := range [...]string{t.Hash, t.InfohashV1, t.InfohashV2} {
		if hash, err := infohash.Parse(raw); err == nil && !slices.Contains(forms, hash) {
			forms = append(forms, hash)
		}
	}
	return forms
}

func (sm *SyncManager) endShares(ctx context.Context, instanceID int, change Change, admitted admitted) {
	_, ender := sm.gateParts()
	if ender == nil || !admitted.endShares {
		return
	}
	reason := change.Kind.shareEndReason()
	if admitted.unread {
		if reason != "" {
			ender.EndShares(ctx, instanceID, change.Hashes, reason)
		}
		return
	}
	stays := sm.staysInCategoryFolder(ctx, instanceID, change)
	moved := slices.DeleteFunc(slices.Clone(admitted.torrents), func(t *qbt.Torrent) bool {
		return !change.mayMove(fsops.ClientPaths(t.SavePath), t) || stays(t)
	})
	if len(moved) == 0 {
		return
	}
	ender.EndShares(ctx, instanceID, TorrentHashes(moved).Hashes(), reason)
}

func (sm *SyncManager) staysInCategoryFolder(ctx context.Context, instanceID int, change Change) func(*qbt.Torrent) bool {
	moves := func(*qbt.Torrent) bool { return false }
	if change.Kind == ChangeRemoveCategories {
		categories, err := sm.instanceCategories(ctx, instanceID)
		if err != nil {
			return moves
		}
		prefs, rule, ok := sm.categoryRule(ctx, instanceID)
		if !ok || prefs.SavePath == "" {
			return moves
		}
		return func(t *qbt.Torrent) bool {
			if t.Progress < 1 && t.DownloadPath != "" {
				return false
			}
			d := fsops.ClientPaths(cmp.Or(t.SavePath, prefs.SavePath))
			defaultSave := d.Clean(prefs.SavePath)
			return CategorySavePath(d, t.Category, categories, defaultSave, rule) == defaultSave
		}
	}
	if change.Kind != ChangeSetCategory && change.Kind != ChangeAutoTMMOn && change.Kind != ChangeEditCategory {
		return moves
	}
	ownFolder, err := sm.categoryOwnFolders(ctx, instanceID)
	if err != nil {
		return moves
	}
	if change.Kind == ChangeEditCategory {
		currentPath, ok := ownFolder(change.EditedCategory)
		if !ok {
			return moves
		}
		nest := true
		if _, rule, ok := sm.categoryRule(ctx, instanceID); ok {
			nest = rule.Nest
		}
		return func(t *qbt.Torrent) bool {
			if t.Category != change.EditedCategory && (!nest || hasExplicitSubcategoryPath(t.Category, change.EditedCategory, ownFolder)) {
				return true
			}
			d := fsops.ClientPaths(cmp.Or(t.SavePath, currentPath, change.Path))
			return sameCategorySavePath(d, currentPath, change.Path)
		}
	}
	return func(t *qbt.Torrent) bool {
		if t.Progress < 1 && t.DownloadPath != "" {
			return false
		}
		category := t.Category
		if change.Kind == ChangeSetCategory {
			category = change.Category
		}
		d := fsops.ClientPaths(t.SavePath)
		folder, _ := ownFolder(category)
		return d.Clean(folder) == d.Clean(t.SavePath)
	}
}

func sameCategorySavePath(d fsops.PathDialect, a, b string) bool {
	if a == "" || b == "" {
		return a == b
	}
	return d.Clean(a) == d.Clean(b)
}

func hasExplicitSubcategoryPath(torrentCat, editedCat string, ownFolder func(string) (string, bool)) bool {
	for cat := torrentCat; cat != editedCat; {
		if p, _ := ownFolder(cat); p != "" {
			return true
		}
		parent, _, ok := strings.CutLast(cat, "/")
		if !ok {
			break
		}
		cat = parent
	}
	return false
}

func (sm *SyncManager) instanceCategories(ctx context.Context, instanceID int) (map[string]qbt.Category, error) {
	_, owner, err := sm.getClientAndSyncManager(ctx, instanceID)
	if err != nil {
		return nil, err
	}
	return readCategories(owner, false), nil
}

func (sm *SyncManager) categoryRule(ctx context.Context, instanceID int) (*qbt.AppPreferences, CategoryPathRule, bool) {
	client, err := sm.clientPool.GetClient(ctx, instanceID)
	if err != nil {
		return nil, CategoryPathRule{}, false
	}
	prefs, err := client.refreshAppPreferences(ctx)
	if err != nil {
		return nil, CategoryPathRule{}, false
	}
	rule, err := sm.CategoryPathRule(ctx, instanceID, prefs)
	if err != nil {
		return nil, CategoryPathRule{}, false
	}
	return prefs, rule, true
}
