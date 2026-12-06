// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"context"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"
)

type ActorKind string

const (
	ActorAutomation    ActorKind = "automation"
	ActorUser          ActorKind = "user"
	ActorBackupRestore ActorKind = "backupRestore"
	ActorClientProxy   ActorKind = "clientProxy"
	ActorCrossSeed     ActorKind = "crossSeed"
)

type Actor struct {
	Kind     ActorKind
	RuleName string
	KeyName  string
	Owner    HoldOwner
	locked   *lockedWrites
}

type HoldOwner struct {
	kind string
	id   int64
}

func NewHoldOwner(kind string, id int64) HoldOwner {
	return HoldOwner{kind: kind, id: id}
}

func (o HoldOwner) Is(kind string, id int64) bool {
	return o.kind != "" && o.kind == kind && o.id == id
}

type DeleteNoter interface {
	NoteDelete(instanceID int, hashes []string, actor Actor)
}

func (sm *SyncManager) SetDeleteNoter(noter DeleteNoter) {
	sm.deleteNoter.Store(&noter)
}

func (sm *SyncManager) noteDelete(instanceID int, hashes []string, actor Actor) {
	if noter := sm.deleteNoter.Load(); noter != nil {
		(*noter).NoteDelete(instanceID, hashes, actor)
	}
}

func (sm *SyncManager) NoteProxiedDelete(ctx context.Context, instanceID int, hashes []string, keyName string) {
	if len(hashes) == 1 && hashes[0] == "all" {
		_, syncManager, _, err := sm.readMainData(ctx, instanceID, mainDataReadCached)
		if err != nil || syncManager == nil {
			log.Debug().Err(err).Int("instanceID", instanceID).Str("client", keyName).
				Msg("No torrent list for the delete note of a proxied delete of all torrents")
			return
		}
		torrents := snapshotIndex(syncManager.SnapshotUnchecked()).Matching(func(*qbt.Torrent) bool { return true })
		hashes = make([]string, len(torrents))
		for i, t := range torrents {
			hashes[i] = t.Hash
		}
	}
	sm.noteDelete(instanceID, hashes, Actor{Kind: ActorClientProxy, KeyName: keyName})
}

func (sm *SyncManager) DeleteTorrents(ctx context.Context, instanceID int, hashes []string, deleteFiles bool, actor Actor) error {
	change, action := Change{Kind: ChangeDelete}, "delete"
	if deleteFiles {
		change.Kind, action = ChangeDeleteWithFiles, "deleteWithFiles"
	}
	release, err := sm.passGate(ctx, instanceID, change.On(hashes), actor)
	if err != nil {
		return err
	}
	defer release()
	log.Debug().
		Int("instanceID", instanceID).
		Int("count", len(hashes)).
		Bool("deleteFiles", deleteFiles).
		Str("actor", string(actor.Kind)).
		Str("ruleName", actor.RuleName).
		Msg("Deleting torrents")
	return sm.bulkAction(ctx, instanceID, hashes, action, actor)
}
