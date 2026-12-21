// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"errors"
	"net/http"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/qbtstub"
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
	anime := func(r *triggerRig) string { return r.p("torrents/anime") }
	for name, tc := range map[string]struct {
		paths   func(r *triggerRig) (current, edited string)
		refused bool
	}{
		"the same path with a trailing separator": {paths: func(r *triggerRig) (string, string) {
			return anime(r), anime(r) + string(filepath.Separator)
		}},
		"another path":                    {paths: func(r *triggerRig) (string, string) { return anime(r), r.p("torrents/anime-new") }, refused: true},
		"an empty path again":             {paths: func(*triggerRig) (string, string) { return "", "" }},
		"a dot in place of an empty path": {paths: func(*triggerRig) (string, string) { return "", "." }, refused: true},
		"an empty path in place of a dot": {paths: func(*triggerRig) (string, string) { return ".", "" }, refused: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.WebAPIVersion = "2.16.2"
			require.NoError(t, r.sm.clientPool.clients[r.instanceID].RefreshCapabilities(t.Context()))
			current, edited := tc.paths(r)
			r.stub.AddCategory("anime", current)
			held := r.perRelease(hashA, "anime")
			held.AutoTMM = true
			r.add(held)
			r.sm.SetHolds(&fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}})

			err := r.sm.EditCategory(t.Context(), r.instanceID, "anime", edited, userActor)

			_, refused := errors.AsType[*HeldError](err)
			require.Equal(t, tc.refused, refused, "got %v", err)
			if !tc.refused {
				require.NoError(t, err)
			}
		})
	}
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
	require.Empty(t, ender.ended, "switching to manual mode without relocation keeps active Shares running")
}

func TestRemoveCategoryEndsSharesOnlyWhenQBittorrentRelocatesTheTorrent(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name      string
		configure func(*qbtstub.Server)
		moves     bool
	}{
		{"relocation on torrent category change is off", func(s *qbtstub.Server) { s.TorrentChangedTMMOff = true }, false},
		{"only relocation on category save path change is off", func(s *qbtstub.Server) { s.CategoryChangedTMMOff = true }, true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			tc.configure(r.stub)
			managed := r.perRelease(hashA, "tv")
			managed.AutoTMM = true
			r.add(managed)
			ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/removeCategories"}
			r.sm.SetShareEnder(ender)

			require.NoError(t, r.sm.RemoveCategories(t.Context(), r.instanceID, []string{"tv"}, userActor))
			require.Equal(t, 1, r.stub.Writes("torrents/removeCategories"))
			var want []endedShares
			if tc.moves {
				want = []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashA)}, change: TorrentChangeMove}}
			}
			require.Equal(t, want, ender.ended)
		})
	}
}

func rawCategoryEdit(r *triggerRig, name, path string) error {
	release, err := r.sm.passGate(r.t.Context(), r.instanceID, Change{Kind: ChangeEditCategory, EditedCategory: name, Path: path}, userActor)
	if err != nil {
		return err
	}
	release()
	return nil
}

func TestEditCategoryWithItsCurrentSavePathBeforePartialEditsRefusesAHeldTorrentOnlyWhenTheEditCanResetItsDownloadPath(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		edit    func(r *triggerRig, path string) error
		refused bool
	}{
		"qui sends the download options of the category back": {edit: func(r *triggerRig, path string) error {
			return r.sm.EditCategory(r.t.Context(), r.instanceID, "anime", path, userActor)
		}},
		"a client leaves the download options out": {edit: func(r *triggerRig, path string) error {
			return rawCategoryEdit(r, "anime", path)
		}, refused: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.AddCategory("anime", r.p("torrents/anime"))
			held := r.perRelease(hashA, "anime")
			held.AutoTMM = true
			r.add(held)
			r.sm.SetHolds(&fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}})

			err := tc.edit(r, r.p("torrents/anime"))

			_, refused := errors.AsType[*HeldError](err)
			require.Equal(t, tc.refused, refused, "got %v", err)
			if !tc.refused {
				require.NoError(t, err)
			}
		})
	}
}

func TestEditCategoryEndsTheShareOfAnIncompleteTorrentWhenTheEditCanResetItsDownloadPath(t *testing.T) {
	t.Parallel()
	moved := []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashA)}, change: TorrentChangeMove}}
	for name, tc := range map[string]struct {
		webAPI     string
		incomplete bool
		qui        bool
		want       []endedShares
	}{
		"an incomplete torrent before WebAPI 2.16.1": {incomplete: true, want: moved},
		"a complete torrent before WebAPI 2.16.1":    {},
		"an incomplete torrent on WebAPI 2.16.1":     {webAPI: "2.16.2", incomplete: true},
		"qui's edit before WebAPI 2.16.1":            {incomplete: true, qui: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.WebAPIVersion, r.stub.Platform = tc.webAPI, "linux"
			require.NoError(t, r.sm.clientPool.clients[r.instanceID].RefreshCapabilities(t.Context()))
			r.stub.AddCategory("anime", "anime")
			torrent := r.perRelease(hashA, "anime")
			torrent.AutoTMM, torrent.SavePath = true, r.p("torrents/anime")
			if tc.incomplete {
				torrent.Incomplete, torrent.DownloadPath = true, r.p("torrents/incomplete")
			}
			r.add(torrent)
			ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/editCategory"}
			r.sm.SetShareEnder(ender)

			if tc.qui {
				require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "anime", r.p("torrents/anime"), userActor))
				require.Equal(t, 1, r.stub.Writes("torrents/editCategory"))
			} else {
				require.NoError(t, rawCategoryEdit(r, "anime", r.p("torrents/anime")))
			}

			require.Equal(t, tc.want, ender.ended)
		})
	}
}

func TestRemoveCategoryKeepsTheShareOfATorrentThatStaysInTheDefaultSavePath(t *testing.T) {
	t.Parallel()
	moved := []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashA)}, change: TorrentChangeMove}}
	for name, tc := range map[string]struct {
		incomplete   bool
		downloadPath string
		want         []endedShares
	}{
		"a complete torrent that still names a download path":         {downloadPath: "torrents/incomplete"},
		"an incomplete torrent in a category without a download path": {incomplete: true, want: moved},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.AddCategory("misc", r.p("torrents"))
			torrent := r.perRelease(hashA, "misc")
			torrent.AutoTMM, torrent.SavePath = true, r.p("torrents")
			torrent.Incomplete = tc.incomplete
			if tc.downloadPath != "" {
				torrent.DownloadPath = r.p(tc.downloadPath)
			}
			r.add(torrent)
			ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/removeCategories"}
			r.sm.SetShareEnder(ender)

			require.NoError(t, r.sm.RemoveCategories(t.Context(), r.instanceID, []string{"misc"}, userActor))

			require.Equal(t, 1, r.stub.Writes("torrents/removeCategories"))
			require.Equal(t, tc.want, ender.ended)
		})
	}
}

func TestRemoveSubcategoryEndsTheShareWhenTheTorrentMovesToTheFolderOfItsParent(t *testing.T) {
	t.Parallel()
	moved := []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashA)}, change: TorrentChangeMove}}
	for name, tc := range map[string]struct {
		webAPI           string
		subcategoriesOff bool
		parentPath       string
		childPath        string
		removed          []string
		want             []endedShares
	}{
		"qBittorrent 5.2 gives the torrent a parent with its own folder": {webAPI: "2.15.1", parentPath: "torrents/tv", want: moved},
		"qBittorrent 5.2 moves the torrent to the folder of the parent and back when both go": {
			webAPI: "2.15.1", parentPath: "torrents/tv", removed: []string{"tv/hd", "tv"}, want: moved,
		},
		"qBittorrent 5.1 with subcategories off keeps the subcategory when its parent goes": {
			subcategoriesOff: true, parentPath: "torrents/tv", childPath: "torrents/hd", removed: []string{"tv"},
		},
		"qBittorrent 5.2 clears the subcategory when its parent goes, with no subcategory setting": {
			webAPI: "2.15.1", parentPath: "torrents/tv", childPath: "torrents/hd", removed: []string{"tv"}, want: moved,
		},
		"qBittorrent 4.6 with subcategories on clears the subcategory when its parent goes": {
			webAPI: "2.9.3", parentPath: "torrents/tv", childPath: "torrents/hd", removed: []string{"tv"}, want: moved,
		},
		"qBittorrent 5.1 with subcategories off clears the category that goes": {
			subcategoriesOff: true, parentPath: "torrents/tv", childPath: "torrents/hd", want: moved,
		},
		"qBittorrent 5.1 clears the category of the torrent": {parentPath: "torrents/tv"},
		"qBittorrent 5.2 leaves the parent when another removed category is not its own": {
			webAPI: "2.15.1", parentPath: "torrents/tv", childPath: "torrents/tv", removed: []string{"tv/hd", "movies"},
		},
		"qBittorrent 4.5, which hides its subcategory setting, may clear the subcategory when its parent goes": {
			webAPI: "2.8.19", subcategoriesOff: true, parentPath: "torrents/tv", childPath: "torrents/hd", removed: []string{"tv"}, want: moved,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.WebAPIVersion, r.stub.SubcategoriesOff = tc.webAPI, tc.subcategoriesOff
			require.NoError(t, r.sm.clientPool.clients[r.instanceID].RefreshCapabilities(t.Context()))
			childPath := r.p(cmp.Or(tc.childPath, "torrents"))
			r.stub.AddCategory("tv", r.p(tc.parentPath))
			r.stub.AddCategory("tv/hd", childPath)
			torrent := r.perRelease(hashA, "tv/hd")
			torrent.AutoTMM, torrent.SavePath = true, childPath
			r.add(torrent)
			ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/removeCategories"}
			r.sm.SetShareEnder(ender)

			removed := tc.removed
			if removed == nil {
				removed = []string{"tv/hd"}
			}
			require.NoError(t, r.sm.RemoveCategories(t.Context(), r.instanceID, removed, userActor))

			require.Equal(t, 1, r.stub.Writes("torrents/removeCategories"))
			require.Equal(t, tc.want, ender.ended)
		})
	}
}

func TestRemoveCategoryFollowsTheVersionItReadAfterAFailedVersionRead(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		removed string
		folder  string
		ended   bool
	}{
		"qBittorrent 5.2 clears the subcategory when its parent goes":         {removed: "tv", folder: "torrents/tv/hd", ended: true},
		"qBittorrent 5.2 gives the torrent the parent that shares its folder": {removed: "tv/hd", folder: "torrents/tv"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.WebAPIVersion = "2.15.1"
			client := r.sm.clientPool.clients[r.instanceID]
			require.NoError(t, client.RefreshCapabilities(t.Context()))
			_, err := r.sm.CategoryPathRule(t.Context(), r.instanceID, &qbt.AppPreferences{})
			require.NoError(t, err)
			r.stub.WebAPIVersionStatus = http.StatusBadGateway
			require.Error(t, client.RefreshCapabilities(t.Context()))
			require.False(t, client.Supports(CapSubcategoriesAlwaysEnabled))
			r.stub.AddCategory("tv/hd", r.p(tc.folder))
			torrent := r.perRelease(hashA, "tv/hd")
			torrent.AutoTMM, torrent.SavePath = true, r.p(tc.folder)
			r.add(torrent)
			ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "torrents/removeCategories"}
			r.sm.SetShareEnder(ender)

			require.NoError(t, r.sm.RemoveCategories(t.Context(), r.instanceID, []string{tc.removed}, userActor))

			require.Equal(t, 1, r.stub.Writes("torrents/removeCategories"))
			var want []endedShares
			if tc.ended {
				want = []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashA)}, change: TorrentChangeMove}}
			}
			require.Equal(t, want, ender.ended)
		})
	}
}

func TestParentCategoryChangeRefusesAHeldTorrentInASubcategoryOnlyWithSubcategoriesOn(t *testing.T) {
	t.Parallel()
	remove := func(r *triggerRig) error {
		return r.sm.RemoveCategories(r.t.Context(), r.instanceID, []string{"tv"}, userActor)
	}
	edit := func(r *triggerRig) error {
		return r.sm.EditCategory(r.t.Context(), r.instanceID, "tv", r.p("torrents/tv-new"), userActor)
	}
	for name, tc := range map[string]struct {
		change           func(r *triggerRig) error
		endpoint         string
		subcategoriesOff bool
		refused          bool
	}{
		"a delete with subcategories off keeps the subcategory": {change: remove, endpoint: "torrents/removeCategories", subcategoriesOff: true},
		"a delete with subcategories on clears the subcategory": {change: remove, endpoint: "torrents/removeCategories", refused: true},
		"an edit with subcategories off leaves the folder of the subcategory": {
			change: edit, endpoint: "torrents/editCategory", subcategoriesOff: true,
		},
		"an edit with subcategories on changes the folder of the subcategory": {change: edit, endpoint: "torrents/editCategory", refused: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newTriggerRig(t)
			r.stub.SubcategoriesOff = tc.subcategoriesOff
			r.stub.AddCategory("tv", r.p("torrents/tv"))
			r.stub.AddCategory("tv/hd", "")
			held := r.perRelease(hashA, "tv/hd")
			held.AutoTMM = true
			r.add(held)
			r.sm.SetHolds(&fakeHolds{held: map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}})

			err := tc.change(r)

			_, refused := errors.AsType[*HeldError](err)
			require.Equal(t, tc.refused, refused, "got %v", err)
			wantWrites := 1
			if tc.refused {
				wantWrites = 0
			} else {
				require.NoError(t, err)
			}
			require.Equal(t, wantWrites, r.stub.Writes(tc.endpoint))
		})
	}
}
