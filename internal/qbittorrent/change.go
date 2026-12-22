// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"slices"
	"strings"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/pkg/infohash"
)

type ChangeKind uint8

const (
	ChangeDelete ChangeKind = iota
	ChangeDeleteWithFiles
	ChangeSetLocation
	ChangeSetSavePath
	ChangeSetDownloadPath
	ChangeSetCategory
	ChangeAutoTMMOn
	ChangeAutoTMMOff
	ChangeRenameTorrent
	ChangeRenameFile
	ChangeRenameFolder
	ChangeFilePriority
	ChangeEditCategory
	ChangeSetPreferences
	ChangeRemoveCategories
	ChangeTrackerEdit
	ChangeStop
)

func (k ChangeKind) String() string {
	switch k {
	case ChangeDelete:
		return "delete"
	case ChangeDeleteWithFiles:
		return "delete with files"
	case ChangeSetLocation:
		return "set location"
	case ChangeSetSavePath:
		return "set save path"
	case ChangeSetDownloadPath:
		return "set download path"
	case ChangeSetCategory:
		return "set category"
	case ChangeAutoTMMOn:
		return "Auto TMM on"
	case ChangeAutoTMMOff:
		return "Auto TMM off"
	case ChangeRenameTorrent:
		return "rename torrent"
	case ChangeRenameFile:
		return "rename file"
	case ChangeRenameFolder:
		return "rename folder"
	case ChangeFilePriority:
		return "file priority"
	case ChangeEditCategory:
		return "edit category"
	case ChangeSetPreferences:
		return "set preferences"
	case ChangeRemoveCategories:
		return "remove categories"
	case ChangeTrackerEdit:
		return "tracker edit"
	case ChangeStop:
		return "stop"
	}
	return ""
}

type Change struct {
	Kind             ChangeKind
	All              bool
	Hashes           []infohash.Hash
	Path             string
	OldPath          string
	NewPath          string
	KeepSavePath     bool
	EditDownloadPath bool
	KeepDownloadPath bool
	Category         string
	EditedCategory   string
	Categories       []string
	DefaultPaths     DefaultPaths
	Trackers         TrackerURLs
}

type TrackerURLs struct {
	Old, New string
	Added    []string
	Removed  []string
}

type DefaultPaths struct {
	SavePath *string `json:"save_path"`
	TempPath *string `json:"temp_path"`
}

func (p DefaultPaths) set() bool {
	return p.SavePath != nil || p.TempPath != nil
}

func (p DefaultPaths) newIn(current qbt.AppPreferences) bool {
	return newPath(p.SavePath, current.SavePath) || newPath(p.TempPath, current.TempPath)
}

func newPath(value *string, current string) bool {
	d := fsops.ClientPaths(current)
	return value != nil && d.Clean(*value) != d.Clean(current)
}

func (c Change) On(ids []string) Change {
	c.All = len(ids) == 1 && ids[0] == "all"
	c.Hashes = c.Hashes[:0:0]
	for _, list := range ids {
		for id := range strings.SplitSeq(list, "|") {
			if hash, err := infohash.Parse(id); err == nil {
				c.Hashes = append(c.Hashes, hash)
			}
		}
	}
	return c
}

func (c Change) mayMove(d fsops.PathDialect, t *qbt.Torrent) bool {
	if t.ContentPath == "" {
		return false
	}
	switch c.Kind {
	case ChangeDelete, ChangeDeleteWithFiles, ChangeRenameFile, ChangeRenameFolder:
		return true
	case ChangeSetLocation:
		return d.Clean(t.SavePath) != d.Clean(c.Path)
	case ChangeSetSavePath:
		return !t.AutoManaged && d.Clean(t.SavePath) != d.Clean(c.Path)
	case ChangeSetDownloadPath:
		if t.AutoManaged {
			return false
		}
		if t.DownloadPath == "" {
			return t.Progress < 1 && c.Path != "" && d.Clean(t.SavePath) != d.Clean(c.Path) &&
				pathAtOrUnder(d, fsops.NormalizePath(d, t.ContentPath), fsops.NormalizePath(d, t.SavePath))
		}
		return d.Clean(t.DownloadPath) != d.Clean(c.Path) &&
			pathAtOrUnder(d, fsops.NormalizePath(d, t.ContentPath), fsops.NormalizePath(d, t.DownloadPath))
	case ChangeSetCategory:
		return t.AutoManaged && t.Category != c.Category
	case ChangeAutoTMMOn:
		return !t.AutoManaged
	case ChangeEditCategory:
		return c.inEditedCategory(t)
	case ChangeSetPreferences:
		return t.AutoManaged
	case ChangeRemoveCategories:
		return t.AutoManaged && c.inRemovedCategories(t)
	case ChangeAutoTMMOff, ChangeRenameTorrent, ChangeFilePriority, ChangeTrackerEdit, ChangeStop:
		return false
	}
	return false
}

func (c Change) holdCounts(t *qbt.Torrent) bool {
	switch c.Kind {
	case ChangeEditCategory:
		return c.inEditedCategory(t)
	case ChangeSetPreferences:
		return t.AutoManaged
	case ChangeRemoveCategories:
		return c.inRemovedCategories(t)
	case ChangeDelete, ChangeDeleteWithFiles, ChangeSetLocation, ChangeSetSavePath, ChangeSetDownloadPath,
		ChangeSetCategory, ChangeAutoTMMOn, ChangeAutoTMMOff, ChangeRenameTorrent, ChangeRenameFile,
		ChangeRenameFolder, ChangeFilePriority, ChangeTrackerEdit, ChangeStop:
		return true
	}
	return true
}

func inCategoryTree(torrentCategory, name string) bool {
	return name != "" && (torrentCategory == name || strings.HasPrefix(torrentCategory, name+"/"))
}

func (c Change) inEditedCategory(t *qbt.Torrent) bool {
	return t.AutoManaged && inCategoryTree(t.Category, c.EditedCategory)
}

func (c Change) namedCategories() []string {
	switch c.Kind {
	case ChangeEditCategory:
		return []string{c.EditedCategory}
	case ChangeRemoveCategories:
		return c.Categories
	default:
		return nil
	}
}

func (c Change) inRemovedCategories(t *qbt.Torrent) bool {
	return slices.ContainsFunc(c.Categories, func(name string) bool {
		return inCategoryTree(t.Category, name)
	})
}

func (k ChangeKind) cleansFolders() bool {
	switch k {
	case ChangeDeleteWithFiles, ChangeSetLocation, ChangeSetSavePath, ChangeSetDownloadPath, ChangeSetCategory,
		ChangeAutoTMMOn, ChangeEditCategory:
		return true
	case ChangeDelete, ChangeAutoTMMOff, ChangeRenameTorrent, ChangeRenameFile, ChangeRenameFolder, ChangeFilePriority,
		ChangeSetPreferences, ChangeRemoveCategories, ChangeTrackerEdit, ChangeStop:
		return false
	}
	return false
}

func (k ChangeKind) shareEndReason() TorrentChange {
	switch k {
	case ChangeDelete, ChangeDeleteWithFiles:
		return TorrentChangeDelete
	case ChangeRenameFile, ChangeRenameFolder:
		return TorrentChangeRename
	case ChangeSetLocation, ChangeSetSavePath, ChangeSetDownloadPath, ChangeSetCategory, ChangeAutoTMMOn,
		ChangeEditCategory, ChangeSetPreferences, ChangeRemoveCategories:
		return TorrentChangeMove
	case ChangeAutoTMMOff, ChangeRenameTorrent, ChangeFilePriority, ChangeTrackerEdit, ChangeStop:
		return ""
	}
	return TorrentChangeMove
}
