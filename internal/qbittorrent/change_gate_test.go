// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/infohash"
)

var errHeldForTest = errors.New("a Transfer holds this torrent")

type fakeHolds struct {
	held   map[infohash.Hash]HoldOwner
	checks int
	mu     sync.Mutex
}

func (f *fakeHolds) HoldsAny(int) bool { return len(f.held) > 0 }

func (f *fakeHolds) Hold(_ int, hash infohash.Hash, actor Actor) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.checks++
	if owner, ok := f.held[hash]; ok && owner != actor.Owner {
		return errHeldForTest
	}
	return nil
}

type endedShares struct {
	hashes         []infohash.Hash
	change         TorrentChange
	writesAtTheEnd int
}

type fakeShareEnder struct {
	active   bool
	stub     *qbtstub.Server
	endpoint string
	ended    []endedShares
	mu       sync.Mutex
}

func (f *fakeShareEnder) SharesActive(int) bool { return f.active }

func (f *fakeShareEnder) EndShares(_ context.Context, _ int, hashes []infohash.Hash, change TorrentChange) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.ended = append(f.ended, endedShares{hashes: hashes, change: change, writesAtTheEnd: f.stub.Writes(f.endpoint)})
}

type gatedWrite struct {
	endpoint string
	write    func(r *triggerRig, actor Actor) error
	endsWith TorrentChange
}

var gatedWrites = map[ChangeKind]gatedWrite{
	ChangeDelete: {"torrents/delete", func(r *triggerRig, actor Actor) error {
		return r.sm.DeleteTorrents(r.t.Context(), r.instanceID, []string{hashA}, false, actor)
	}, TorrentChangeDelete},
	ChangeDeleteWithFiles: {"torrents/delete", func(r *triggerRig, actor Actor) error {
		return r.sm.DeleteTorrents(r.t.Context(), r.instanceID, []string{hashA}, true, actor)
	}, TorrentChangeDelete},
	ChangeSetLocation: {"torrents/setLocation", func(r *triggerRig, actor Actor) error {
		return r.sm.SetLocation(r.t.Context(), r.instanceID, []string{hashA}, r.p("torrents/movies"), actor)
	}, TorrentChangeMove},
	ChangeSetCategory: {"torrents/setCategory", func(r *triggerRig, actor Actor) error {
		return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "movies", actor)
	}, ""},
	ChangeAutoTMMOn: {"torrents/setAutoManagement", func(r *triggerRig, actor Actor) error {
		return r.sm.SetAutoTMM(r.t.Context(), r.instanceID, []string{hashA}, true, actor)
	}, TorrentChangeMove},
	ChangeAutoTMMOff: {"torrents/setAutoManagement", func(r *triggerRig, actor Actor) error {
		return r.sm.SetAutoTMM(r.t.Context(), r.instanceID, []string{hashA}, false, actor)
	}, ""},
	ChangeRenameTorrent: {"torrents/rename", func(r *triggerRig, actor Actor) error {
		return r.sm.RenameTorrent(r.t.Context(), r.instanceID, hashA, "New name", actor)
	}, ""},
	ChangeRenameFile: {"torrents/renameFile", func(r *triggerRig, actor Actor) error {
		return r.sm.RenameTorrentFile(r.t.Context(), r.instanceID, hashA, "Show.S01E01.mkv", "Renamed.mkv", actor)
	}, TorrentChangeRename},
	ChangeRenameFolder: {"torrents/renameFolder", func(r *triggerRig, actor Actor) error {
		return r.sm.RenameTorrentFolder(r.t.Context(), r.instanceID, hashA, "Show", "Renamed", actor)
	}, TorrentChangeRename},
	ChangeFilePriority: {"torrents/filePrio", func(r *triggerRig, actor Actor) error {
		return r.sm.SetTorrentFilePriority(r.t.Context(), r.instanceID, hashA, []int{0}, 0, actor)
	}, ""},
}

var ungatedHere = map[ChangeKind]string{
	ChangeSetSavePath:     "only the client proxy sends it",
	ChangeSetDownloadPath: "only the client proxy sends it",
	ChangeEditCategory:    "a category edit is not gated yet",
}

func newGateRig(t *testing.T, endpoint string) (*triggerRig, *fakeHolds, *fakeShareEnder) {
	t.Helper()
	r := newTriggerRig(t)
	r.add(r.perRelease(hashA, "tv"), r.perRelease(hashB, "tv"))
	holds := &fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}}
	ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: endpoint}
	r.sm.SetHolds(holds)
	r.sm.SetShareEnder(ender)
	return r, holds, ender
}

func mustParseHash(t *testing.T, s string) infohash.Hash {
	t.Helper()
	hash, err := infohash.Parse(s)
	require.NoError(t, err)
	return hash
}

func TestEveryKindOfChangeHasAGatedWriteOrAReason(t *testing.T) {
	t.Parallel()
	for kind := ChangeKind(0); kind.String() != ""; kind++ {
		_, gated := gatedWrites[kind]
		_, reason := ungatedHere[kind]
		require.NotEqual(t, gated, reason, "%s needs a gated write or a reason why it has none", kind)
	}
}

func TestTheGateRefusesAHeldTorrentToAnyoneButItsOwner(t *testing.T) {
	t.Parallel()
	for kind, w := range gatedWrites {
		t.Run(kind.String(), func(t *testing.T) {
			t.Parallel()
			r, _, ender := newGateRig(t, w.endpoint)

			err := w.write(r, Actor{Kind: ActorUser})
			heldErr, ok := errors.AsType[*HeldError](err)
			require.True(t, ok, "a write to a held torrent fails with a HeldError, got %v", err)
			require.ErrorIs(t, err, errHeldForTest)
			require.Contains(t, heldErr.Hashes, mustParseHash(t, hashA))
			require.Zero(t, r.stub.Writes(w.endpoint), "a refused write sends nothing to qBittorrent")
			require.Empty(t, ender.ended, "a refused write ends no Share")

			_ = w.write(r, Actor{Kind: ActorUser, Owner: NewHoldOwner("transfer", 1)})
			require.Equal(t, 1, r.stub.Writes(w.endpoint), "the owner of the hold changes its own torrent")
		})
	}
}

func TestTheGateEndsTheSharesThatAChangeCanMoveBeforeTheWrite(t *testing.T) {
	t.Parallel()
	for kind, w := range gatedWrites {
		t.Run(kind.String(), func(t *testing.T) {
			t.Parallel()
			r, holds, ender := newGateRig(t, w.endpoint)
			holds.held = nil

			_ = w.write(r, Actor{Kind: ActorUser})

			require.Equal(t, 1, r.stub.Writes(w.endpoint), "the write goes through")
			if w.endsWith == "" {
				require.Empty(t, ender.ended, "%s moves no file of a torrent without Auto TMM", kind)
				return
			}
			require.Equal(t, []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashA)}, change: w.endsWith}}, ender.ended)
		})
	}
}

func TestSetCategoryEndsTheShareOfAnAutoTMMTorrentAndASameFolderMoveDoesNot(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	managed := r.perRelease(hashA, "tv")
	managed.AutoTMM = true
	r.add(managed)
	ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/setCategory"}
	r.sm.SetShareEnder(ender)

	require.NoError(t, r.sm.SetCategory(t.Context(), r.instanceID, []string{hashA}, "movies", userActor))
	require.Equal(t, []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashA)}, change: TorrentChangeMove}}, ender.ended,
		"the Share ends before qBittorrent moves the files")

	same := newTriggerRig(t)
	still := same.perRelease(hashB, "tv")
	same.add(still)
	stays := &fakeShareEnder{active: true, stub: same.stub, endpoint: "torrents/setLocation"}
	same.sm.SetShareEnder(stays)
	require.NoError(t, same.sm.SetLocation(t.Context(), same.instanceID, []string{hashB}, still.SavePath, userActor))
	require.Equal(t, 1, same.stub.Writes("torrents/setLocation"))
	require.Empty(t, stays.ended, "a move to the folder the torrent is in keeps its Share")
}

func TestTheGateSendsNoRequestWhenNothingIsHeldAndNoShareRuns(t *testing.T) {
	t.Parallel()
	requests := func(gated bool) int {
		r := newTriggerRig(t)
		r.add(r.perRelease(hashA, "tv"))
		holds := &fakeHolds{}
		if gated {
			r.sm.SetHolds(holds)
			r.sm.SetShareEnder(&fakeShareEnder{stub: r.stub})
		}
		before := r.stub.Requests()
		require.NoError(t, r.sm.SetAutoTMM(t.Context(), r.instanceID, []string{hashA}, false, userActor))
		_ = r.sm.RenameTorrentFile(t.Context(), r.instanceID, hashA, "Show.S01E01.mkv", "Renamed.mkv", userActor)
		_ = r.sm.SetAutoTMM(t.Context(), r.instanceID, []string{hashC}, false, userActor)
		require.Zero(t, holds.checks, "nothing is held, so the gate checks no hash")
		return r.stub.Requests() - before
	}
	require.Equal(t, requests(false), requests(true))
}

func TestTheGateEndsTheSharesOfTheNamedTorrentsWhenItCannotReadTheList(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		change Change
		want   []endedShares
	}{
		{Change{Kind: ChangeDelete}, []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashC)}, change: TorrentChangeDelete}}},
		{Change{Kind: ChangeSetLocation, Path: "/elsewhere"}, []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashC)}, change: TorrentChangeMove}}},
		{Change{Kind: ChangeSetCategory, Category: "movies"}, []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashC)}, change: TorrentChangeMove}}},
		{Change{Kind: ChangeAutoTMMOn}, []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashC)}, change: TorrentChangeMove}}},
		{Change{Kind: ChangeRenameTorrent}, nil},
		{Change{Kind: ChangeFilePriority}, nil},
		{Change{Kind: ChangeAutoTMMOff}, nil},
	} {
		r := newTriggerRig(t)
		r.add(r.perRelease(hashA, "tv"))
		ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/delete"}
		r.sm.SetShareEnder(ender)
		r.stub.FailSyncs = r.stub.Syncs() + 100
		require.NoError(t, r.sm.passGate(t.Context(), r.instanceID, tc.change.On([]string{hashC}), userActor))
		require.Equal(t, tc.want, ender.ended, tc.change.Kind.String())
	}
}

func TestARenameWithAnEmptyPathEndsNoShare(t *testing.T) {
	t.Parallel()
	r, holds, ender := newGateRig(t, "torrents/renameFile")
	holds.held = nil

	require.Error(t, r.sm.RenameTorrentFile(t.Context(), r.instanceID, hashA, " ", "Renamed.mkv", userActor))
	require.Error(t, r.sm.RenameTorrentFile(t.Context(), r.instanceID, hashA, "Show.S01E01.mkv", "", userActor))
	require.Error(t, r.sm.RenameTorrentFolder(t.Context(), r.instanceID, hashA, "", "Renamed", userActor))
	require.Error(t, r.sm.RenameTorrentFolder(t.Context(), r.instanceID, hashA, "Show", " ", userActor))

	require.Zero(t, r.stub.Writes("torrents/renameFile")+r.stub.Writes("torrents/renameFolder"))
	require.Empty(t, ender.ended, "a rename that qui turns down ends no Share")
}

func TestAHoldOnTheInstanceReadsNothingForACachedOrUnnamedTorrent(t *testing.T) {
	t.Parallel()
	requests := func(gated bool) int {
		r := newTriggerRig(t)
		r.add(r.perRelease(hashA, "tv"), r.perRelease(hashB, "tv"))
		if gated {
			r.sm.SetHolds(&fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}})
			r.sm.SetShareEnder(&fakeShareEnder{stub: r.stub})
		}
		_, err := r.sm.GetTorrentRefs(t.Context(), r.instanceID, TorrentRefFilter{Hashes: []infohash.Hash{mustParseHash(t, hashB)}})
		require.NoError(t, err)
		before := r.stub.Requests()
		require.NoError(t, r.sm.SetAutoTMM(t.Context(), r.instanceID, []string{hashB}, false, userActor))
		_ = r.sm.SetAutoTMM(t.Context(), r.instanceID, []string{"not a hash"}, false, userActor)
		return r.stub.Requests() - before
	}
	require.Equal(t, requests(false), requests(true))
}

func TestSetCategoryAfterAutoTMMOffInTheSameRunKeepsTheShare(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	managed := r.perRelease(hashA, "tv")
	managed.AutoTMM = true
	r.add(managed)
	ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/setCategory"}
	r.sm.SetShareEnder(ender)
	_, err := r.sm.GetTorrentRefs(t.Context(), r.instanceID, TorrentRefFilter{Hashes: []infohash.Hash{mustParseHash(t, hashA)}})
	require.NoError(t, err)

	require.NoError(t, r.sm.SetAutoTMM(t.Context(), r.instanceID, []string{hashA}, false, userActor))
	require.NoError(t, r.sm.SetCategory(t.Context(), r.instanceID, []string{hashA}, "movies", userActor))

	require.Equal(t, 1, r.stub.Writes("torrents/setCategory"))
	require.Empty(t, ender.ended, "with Auto TMM off, the category change moves no file, so the Share keeps running")
}

func TestADeleteWithFilesReadsNothingMoreWithoutHelperTorrents(t *testing.T) {
	t.Parallel()
	requests := func(deleteFiles bool) int {
		r := newTriggerRig(t)
		r.add(r.perRelease(hashA, "tv"))
		before := r.stub.Requests()
		_ = r.sm.DeleteTorrents(t.Context(), r.instanceID, []string{hashC}, deleteFiles, userActor)
		return r.stub.Requests() - before
	}
	require.Equal(t, requests(false), requests(true))
}

func TestAShareEndsOnlyWhenTheFilesLeaveTheirFolder(t *testing.T) {
	t.Parallel()
	moved := []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashA)}, change: TorrentChangeMove}}
	for name, tc := range map[string]struct {
		category     string
		autoTMM      bool
		incomplete   bool
		downloadPath bool
		write        func(r *triggerRig) error
		want         []endedShares
	}{
		"set category to another category in the same folder": {autoTMM: true, write: func(r *triggerRig) error {
			return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "tv-alt", userActor)
		}},
		"auto TMM on in the folder of its category": {category: "tv-alt", write: func(r *triggerRig) error {
			return r.sm.SetAutoTMM(r.t.Context(), r.instanceID, []string{hashA}, true, userActor)
		}},
		"auto TMM on in a category whose folder comes from the default save path": {want: moved, write: func(r *triggerRig) error {
			return r.sm.SetAutoTMM(r.t.Context(), r.instanceID, []string{hashA}, true, userActor)
		}},
		"set category to a category whose folder comes from the default save path": {category: "tv-alt", autoTMM: true, want: moved, write: func(r *triggerRig) error {
			return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "tv", userActor)
		}},
		"set category to a category in another folder": {autoTMM: true, want: moved, write: func(r *triggerRig) error {
			return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "movies", userActor)
		}},
		"set category of an incomplete torrent in its download path": {autoTMM: true, incomplete: true, want: moved, write: func(r *triggerRig) error {
			return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "tv-alt", userActor)
		}},
		"set category of a complete torrent that still names a download path": {autoTMM: true, downloadPath: true, write: func(r *triggerRig) error {
			return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "tv-alt", userActor)
		}},
		"set location out of the folder of its category": {want: moved, write: func(r *triggerRig) error {
			return r.sm.SetLocation(r.t.Context(), r.instanceID, []string{hashA}, r.p("torrents/movies"), userActor)
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.AddCategory("tv-alt", r.p("torrents/tv"))
			torrent := r.perRelease(hashA, cmp.Or(tc.category, "tv"))
			torrent.SavePath, torrent.AutoTMM = r.p("torrents/tv"), tc.autoTMM
			if tc.incomplete || tc.downloadPath {
				torrent.Incomplete, torrent.DownloadPath = tc.incomplete, r.p("torrents/incomplete")
			}
			r.add(torrent)
			ender := &fakeShareEnder{active: true, stub: r.stub}
			r.sm.SetShareEnder(ender)

			require.NoError(t, tc.write(r))

			require.Equal(t, tc.want, ender.ended)
		})
	}
}
