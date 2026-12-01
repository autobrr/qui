// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/pkg/infohash"
)

func TestEditCategorySubcategoriesOffPreservesChildShares(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.stub.SubcategoriesOff = true
	r.stub.AddCategory("tv/hd", "")
	child := r.perRelease(hashA, "tv/hd")
	child.AutoTMM = true
	r.add(child)
	ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/editCategory"}
	r.sm.SetShareEnder(ender)

	require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "tv", r.p("torrents/tv-new"), userActor))
	require.Equal(t, 1, r.stub.Writes("torrents/editCategory"))
	require.Empty(t, ender.ended, "child category stays flat when subcategories are off")
}

func TestEditCategoryWithItsCurrentSavePathPassesAHeldTorrent(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.stub.WebAPIVersion = "2.16.2"
	require.NoError(t, r.sm.clientPool.clients[r.instanceID].RefreshCapabilities(t.Context()))
	r.stub.AddCategory("anime", r.p("torrents/anime"))
	held := r.perRelease(hashA, "anime")
	held.AutoTMM = true
	r.add(held)
	r.sm.SetHolds(&fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}})

	require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "anime", r.p("torrents/anime"), userActor))
	require.Equal(t, 1, r.stub.Writes("torrents/editCategory"))

	_, refused := errors.AsType[*HeldError](r.sm.EditCategory(t.Context(), r.instanceID, "anime", r.p("torrents/anime-new"), userActor))
	require.True(t, refused)
	require.Equal(t, 1, r.stub.Writes("torrents/editCategory"))
}

func TestEditCategoryWithRelocationDisabledPreservesShares(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.stub.CategoryChangedTMMOff = true
	managed := r.perRelease(hashA, "tv")
	managed.AutoTMM = true
	r.add(managed)
	ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/editCategory"}
	r.sm.SetShareEnder(ender)

	require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "tv", r.p("torrents/tv-new"), userActor))
	require.Equal(t, 1, r.stub.Writes("torrents/editCategory"))
	_, heldByGate := errors.AsType[*HeldError](r.sm.RemoveCategories(t.Context(), r.instanceID, []string{"tv"}, userActor))
	require.False(t, heldByGate)
	require.Equal(t, 1, r.stub.Writes("torrents/removeCategories"))
	require.Empty(t, ender.ended, "switching to manual mode without relocation keeps active Shares running")
}

func TestEditCategoryWithItsCurrentSavePathRefusesAHeldTorrentBeforePartialEdits(t *testing.T) {
	t.Parallel()
	r := newTriggerRig(t)
	r.stub.AddCategory("anime", r.p("torrents/anime"))
	held := r.perRelease(hashA, "anime")
	held.AutoTMM = true
	r.add(held)
	r.sm.SetHolds(&fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}})

	_, refused := errors.AsType[*HeldError](r.sm.EditCategory(t.Context(), r.instanceID, "anime", r.p("torrents/anime"), userActor))
	require.True(t, refused, "before WebAPI 2.16.1 an edit without downloadPathEnabled resets the download path")
	require.Zero(t, r.stub.Writes("torrents/editCategory"))
}
