// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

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
