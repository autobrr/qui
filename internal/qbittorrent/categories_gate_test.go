// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"testing"

	"github.com/stretchr/testify/require"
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

	require.NoError(t, r.sm.EditCategory(t.Context(), r.instanceID, "tv", r.p("torrents/tv-new")))
	require.Equal(t, 1, r.stub.Writes("torrents/editCategory"))
	require.Empty(t, ender.ended, "child category stays flat when subcategories are off")
}
