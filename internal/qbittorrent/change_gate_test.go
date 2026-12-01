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
		"set category to a category whose folder comes from the default save path": {category: "tv-alt", autoTMM: true, want: moved, write: func(r *triggerRig) error {
			return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "tv", userActor)
		}},
		"set category of an incomplete torrent in its download path": {autoTMM: true, incomplete: true, want: moved, write: func(r *triggerRig) error {
			return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "tv-alt", userActor)
		}},
		"set category of a complete torrent that still names a download path": {autoTMM: true, downloadPath: true, write: func(r *triggerRig) error {
			return r.sm.SetCategory(r.t.Context(), r.instanceID, []string{hashA}, "tv-alt", userActor)
		}},
		"set location to the folder it is in": {write: func(r *triggerRig) error {
			return r.sm.SetLocation(r.t.Context(), r.instanceID, []string{hashA}, r.p("torrents/tv"), userActor)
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

func TestCategoryChangesRespectHoldsAndShares(t *testing.T) {
	t.Parallel()

	t.Run("edit category refuses held auto-managed torrent and subcategory", func(t *testing.T) {
		t.Parallel()
		for _, cat := range []string{"tv", "tv/hd"} {
			r := newTriggerRig(t)
			r.stub.AddCategory("movies", r.p("torrents/movies"))
			managed := r.perRelease(hashA, cat)
			managed.AutoTMM = true
			r.add(managed, r.perRelease(hashB, "movies"))
			holds := &fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}}
			ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/editCategory"}
			r.sm.SetHolds(holds)
			r.sm.SetShareEnder(ender)

			err := r.sm.EditCategory(t.Context(), r.instanceID, "tv", r.p("torrents/tv-new"), userActor)
			heldErr, ok := errors.AsType[*HeldError](err)
			require.True(t, ok, "got %v", err)
			require.ErrorIs(t, err, errHeldForTest)
			require.Contains(t, heldErr.Hashes, mustParseHash(t, hashA))
			require.Zero(t, r.stub.Writes("torrents/editCategory"))
			require.Empty(t, ender.ended)

			require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "movies", r.p("torrents/movies-new"), userActor))
			require.Equal(t, 1, r.stub.Writes("torrents/editCategory"))
		}
	})

	t.Run("edit category skips manual-mode and unchanged paths and ends shares when path changes", func(t *testing.T) {
		t.Parallel()
		r := newTriggerRig(t)
		r.stub.AddCategory("anime", r.p("torrents/anime"))
		manual := r.perRelease(hashA, "tv")
		manual.AutoTMM = false
		managed := r.perRelease(hashB, "anime")
		managed.AutoTMM = true
		r.add(manual, managed)
		holds := &fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}}
		ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/editCategory"}
		r.sm.SetHolds(holds)
		r.sm.SetShareEnder(ender)

		require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "tv", r.p("torrents/tv-new"), userActor))
		require.Equal(t, 1, r.stub.Writes("torrents/editCategory"))
		require.Empty(t, ender.ended)

		require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "anime", r.p("torrents/anime"), userActor))
		require.Equal(t, 2, r.stub.Writes("torrents/editCategory"))
		require.Empty(t, ender.ended, "an unchanged savePath moves nothing and keeps the Share running")

		require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "anime", r.p("torrents/anime-new"), userActor))
		require.Equal(t, []endedShares{{
			hashes:         []infohash.Hash{mustParseHash(t, hashB)},
			change:         TorrentChangeMove,
			writesAtTheEnd: 2,
		}}, ender.ended)
	})

	t.Run("remove categories refuses held torrents regardless of AutoTMM and ends moving shares", func(t *testing.T) {
		t.Parallel()
		for _, autoTMM := range []bool{true, false} {
			r := newTriggerRig(t)
			held := r.perRelease(hashA, "tv/hd")
			held.AutoTMM = autoTMM
			r.add(held, r.perRelease(hashB, "movies"))
			holds := &fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}}
			ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/removeCategories"}
			r.sm.SetHolds(holds)
			r.sm.SetShareEnder(ender)

			err := r.sm.RemoveCategories(t.Context(), r.instanceID, []string{"movies", "tv"}, userActor)
			_, ok := errors.AsType[*HeldError](err)
			require.True(t, ok, "got %v", err)
			require.Zero(t, r.stub.Writes("torrents/removeCategories"))
			require.Empty(t, ender.ended)

			err = r.sm.RemoveCategories(t.Context(), r.instanceID, []string{"movies"}, userActor)
			_, heldByGate := errors.AsType[*HeldError](err)
			require.False(t, heldByGate)
			require.Equal(t, 1, r.stub.Writes("torrents/removeCategories"))
			require.Empty(t, ender.ended, "manual-mode torrent does not move on category removal")
		}

		r := newTriggerRig(t)
		managed := r.perRelease(hashB, "tv")
		managed.AutoTMM = true
		r.add(managed)
		ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/removeCategories"}
		r.sm.SetShareEnder(ender)
		err := r.sm.RemoveCategories(t.Context(), r.instanceID, []string{"tv"}, userActor)
		_, heldByGate := errors.AsType[*HeldError](err)
		require.False(t, heldByGate)
		require.Equal(t, 1, r.stub.Writes("torrents/removeCategories"))
		require.Equal(t, []endedShares{{
			hashes:         []infohash.Hash{mustParseHash(t, hashB)},
			change:         TorrentChangeMove,
			writesAtTheEnd: 0,
		}}, ender.ended)
	})

	t.Run("edit category ends share on empty-to-dot change and preserves nested child with explicit savePath", func(t *testing.T) {
		t.Parallel()
		r := newTriggerRig(t)
		r.stub.AddCategory("defaultcat", "")
		r.stub.AddCategory("tv/custom", r.p("torrents/hd-custom"))
		dotTorrent := r.perRelease(hashA, "defaultcat")
		dotTorrent.AutoTMM = true
		childTorrent := r.perRelease(hashB, "tv/custom")
		childTorrent.AutoTMM = true
		r.add(dotTorrent, childTorrent)
		ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/editCategory"}
		r.sm.SetShareEnder(ender)

		require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "tv", r.p("torrents/tv-new"), userActor))
		require.Empty(t, ender.ended, "child category with explicit savePath stays in place")

		require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "defaultcat", ".", userActor))
		require.Equal(t, []endedShares{{
			hashes:         []infohash.Hash{mustParseHash(t, hashA)},
			change:         TorrentChangeMove,
			writesAtTheEnd: 1,
		}}, ender.ended)
	})

	t.Run("category changes fail closed when share active and sync fails and reject newline category names", func(t *testing.T) {
		t.Parallel()
		r := newTriggerRig(t)
		ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/editCategory"}
		r.sm.SetShareEnder(ender)
		r.stub.FailSyncs = r.stub.Syncs() + 100

		err := r.sm.EditCategory(t.Context(), r.instanceID, "tv", r.p("torrents/tv-new"), userActor)
		_, isCheckErr := errors.AsType[*HoldCheckError](err)
		require.True(t, isCheckErr, "got %v", err)
		require.Zero(t, r.stub.Writes("torrents/editCategory"))

		r2 := newTriggerRig(t)
		r2.sm.SetShareEnder(&fakeShareEnder{active: true, stub: r2.stub, endpoint: "torrents/removeCategories"})
		r2.stub.FailSyncs = r2.stub.Syncs() + 100
		err = r2.sm.RemoveCategories(t.Context(), r2.instanceID, []string{"tv"}, userActor)
		_, isCheckErr = errors.AsType[*HoldCheckError](err)
		require.True(t, isCheckErr, "got %v", err)
		require.Zero(t, r2.stub.Writes("torrents/removeCategories"))

		for _, bad := range []string{"movies\ntv", "movies\rtv"} {
			require.ErrorIs(t, r.sm.RemoveCategories(t.Context(), r.instanceID, []string{bad}, userActor), ErrInvalidCategoryName)
		}
		require.Zero(t, r.stub.Writes("torrents/removeCategories"))
	})
}
