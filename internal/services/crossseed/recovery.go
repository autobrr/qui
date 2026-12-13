// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"math"
	"slices"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/linktree"
	"github.com/autobrr/qui/internal/services/runhistory"
)

type recoveryLayout qbt.TorrentFiles

type linkedFileCheck struct {
	blockedLinkedFile  string
	blockedLinkedBytes int64
	confirmedMismatch  bool
	estimate           *runhistory.RecoveryEstimate
}

func (facts *AddFacts) localHardlinks(tree *linktree.Tree, instance *models.Instance, route *candidateRoute, files qbt.TorrentFiles) recoveryLayout {
	if tree.Kind != linktree.Hardlink || route != nil || facts.PoolMember || models.FilesystemAccessMode(instance) != models.FilesystemModeLocal {
		return nil
	}
	if len(tree.Files) != len(facts.LinkedPaths) {
		return nil
	}
	for _, file := range tree.Files {
		if _, linked := facts.LinkedPaths[file.TorrentPath]; !linked || !file.Created {
			return nil
		}
	}
	return recoveryLayout(files)
}

func (layout recoveryLayout) matches(files qbt.TorrentFiles, pieces int) bool {
	if len(layout) != len(files) || len(files) == 0 {
		return false
	}
	var size int64
	last := -1
	for i, file := range files {
		expected := layout[i]
		if file.Name != expected.Name || file.Size != expected.Size || file.Size <= 0 || file.Size > math.MaxInt64-size ||
			file.Priority <= 0 || !validPieceRange(file.PieceRange, pieces) || !slices.Equal(file.PieceRange, expected.PieceRange) {
			return false
		}
		if start := file.PieceRange[0]; start < last || start > last+1 {
			return false
		}
		last = file.PieceRange[1]
		size += file.Size
	}
	return last+1 == pieces
}

func assessLinkedFiles(files qbt.TorrentFiles, pieces []qbt.PieceState, linked map[string]struct{}, layout recoveryLayout) *linkedFileCheck {
	check := new(linkedFileCheck)
	if len(linked) > 0 && layout.matches(files, len(pieces)) {
		check.estimate = new(runhistory.RecoveryEstimate)
	}
	shared, rangesKnown := unlinkedBoundaries(files, len(pieces), linked)
	for _, file := range files {
		_, hardlink := linked[file.Name]
		incompleteLink := hardlink && file.Progress < 1
		if check.estimate == nil && !incompleteLink {
			continue
		}
		state := assessFilePieces(file.PieceRange, pieces, shared, check.estimate != nil)
		if incompleteLink && state.blocked && check.blockedLinkedFile == "" {
			check.blockedLinkedFile = file.Name
			check.blockedLinkedBytes = int64((1 - float64(file.Progress)) * float64(file.Size))
			check.confirmedMismatch = rangesKnown && file.Size > 0 && state.confirmed
		}
		if check.estimate != nil {
			check.includeFile(file, hardlink, state)
		}
		if check.blockedLinkedFile != "" && check.estimate == nil {
			break
		}
	}
	if e := check.estimate; e != nil && e.KeptFiles+e.CopyFiles != len(linked) {
		check.estimate = nil
	}
	return check
}

func (check *linkedFileCheck) includeFile(file qbt.TorrentFile, linked bool, state filePieces) {
	e := check.estimate
	switch {
	case state.uncertain || state.missing != (file.Progress < 1):
		check.estimate = nil
	case linked && state.missing:
		e.CopyFiles++
		e.CopyBytes += file.Size
		e.SharedPiece = e.SharedPiece || state.shared
	case linked:
		e.KeptFiles++
		e.KeptBytes += file.Size
	case state.missing:
		e.PendingBytes += file.Size
	}
}

type filePieces struct {
	missing, shared, uncertain bool
	blocked, confirmed         bool
}

func assessFilePieces(bounds []int, pieces []qbt.PieceState, shared []bool, estimate bool) filePieces {
	if !validPieceRange(bounds, len(pieces)) {
		return filePieces{blocked: true, uncertain: true}
	}
	var state filePieces
	for p := bounds[0]; p <= bounds[1]; p++ {
		if pieces[p] == qbt.PieceStateAlreadyDownloaded {
			continue
		}
		state.missing = true
		if pieces[p] != qbt.PieceStateNotDownloadYet {
			state.uncertain = true
		}
		if shared[p] {
			state.shared = true
		} else if !state.blocked {
			state.blocked = true
			state.confirmed = pieces[p] == qbt.PieceStateNotDownloadYet
			if !estimate {
				return state
			}
		}
	}
	return state
}

func unlinkedBoundaries(files qbt.TorrentFiles, pieceCount int, linked map[string]struct{}) ([]bool, bool) {
	shared := make([]bool, pieceCount)
	rangesKnown := true
	for _, file := range files {
		if _, ok := linked[file.Name]; ok || file.Size <= 0 {
			continue
		}
		if !validPieceRange(file.PieceRange, pieceCount) {
			rangesKnown = false
		}
		if len(file.PieceRange) < 2 {
			continue
		}
		for _, p := range file.PieceRange[:2] {
			if p >= 0 && p < len(shared) {
				shared[p] = true
			}
		}
	}
	return shared, rangesKnown
}

func validPieceRange(bounds []int, pieces int) bool {
	return len(bounds) >= 2 && bounds[0] >= 0 && bounds[0] <= bounds[1] && bounds[1] < pieces
}
