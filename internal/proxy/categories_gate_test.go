// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"context"
	"net/http"
	"net/url"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/infohash"
)

type endedProxyShares struct {
	hashes    []infohash.Hash
	change    qbittorrent.TorrentChange
	stubCalls int
}

type fakeProxyShareEnder struct {
	active   bool
	stub     *qbtstub.Server
	endpoint string
	ended    []endedProxyShares
}

func (f *fakeProxyShareEnder) SharesActive(int) bool { return f.active }

func (f *fakeProxyShareEnder) EndShares(_ context.Context, _ int, hashes []infohash.Hash, change qbittorrent.TorrentChange) {
	f.ended = append(f.ended, endedProxyShares{
		hashes:    hashes,
		change:    change,
		stubCalls: f.stub.Calls(f.endpoint),
	})
}

func TestProxyEditCategoryShareGate(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	r.stub.AddCategory("tv", "")
	r.stub.AddCategory("tv/hd", "")
	child := r.perRelease(proxyHashA, "tv/hd")
	child.AutoTMM = true
	r.add(child)
	ender := &fakeProxyShareEnder{active: true, stub: r.stub, endpoint: "torrents/editCategory"}
	r.handler.syncManager.SetShareEnder(ender)

	body := url.Values{"category": {"tv/hd"}, "savePath": {r.p("torrents/tv/hd")}}.Encode()
	require.Equal(t, http.StatusOK, r.post(r.handler.handleEditCategory, "torrents/editCategory", body).Code)
	require.Equal(t, 1, r.stub.Calls("torrents/editCategory"))
	require.Empty(t, ender.ended)

	rec := r.post(r.handler.handleEditCategory, "torrents/editCategory", "category=tv/hd&ratioLimit=2")
	require.NotContains(t, []int{http.StatusConflict, http.StatusServiceUnavailable}, rec.Code)
	require.Equal(t, 2, r.stub.Calls("torrents/editCategory"))
	require.Empty(t, ender.ended)

	parentMoveBody := url.Values{"category": {"tv"}, "savePath": {r.p("torrents/tv-new")}}.Encode()
	require.Equal(t, http.StatusOK, r.post(r.handler.handleEditCategory, "torrents/editCategory", parentMoveBody).Code)
	require.Equal(t, 3, r.stub.Calls("torrents/editCategory"))
	require.Empty(t, ender.ended)

	moveBody := url.Values{"category": {"tv/hd"}, "savePath": {r.p("torrents/tv-new")}}.Encode()
	require.Equal(t, http.StatusOK, r.post(r.handler.handleEditCategory, "torrents/editCategory", moveBody).Code)
	require.Equal(t, 4, r.stub.Calls("torrents/editCategory"))
	require.Equal(t, []endedProxyShares{{
		hashes:    []infohash.Hash{mustHash(t, proxyHashA)},
		change:    qbittorrent.TorrentChangeMove,
		stubCalls: 3,
	}}, ender.ended)
}

func TestProxyRemoveCategoriesShareGate(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	r.stub.AddCategory("flat", r.p("torrents"))
	flat := r.perRelease(proxyHashA, "flat")
	flat.AutoTMM = true
	moving := r.perRelease(proxyHashB, "tv")
	moving.AutoTMM = true
	r.add(flat, moving)
	ender := &fakeProxyShareEnder{active: true, stub: r.stub, endpoint: "torrents/removeCategories"}
	r.handler.syncManager.SetShareEnder(ender)

	rec := r.post(r.handler.handleRemoveCategories, "torrents/removeCategories", "categories=flat")
	require.NotContains(t, []int{http.StatusConflict, http.StatusServiceUnavailable}, rec.Code)
	require.Equal(t, 1, r.stub.Calls("torrents/removeCategories"))
	require.Empty(t, ender.ended)

	rec = r.post(r.handler.handleRemoveCategories, "torrents/removeCategories", "categories=tv")
	require.NotContains(t, []int{http.StatusConflict, http.StatusServiceUnavailable}, rec.Code)
	require.Equal(t, 2, r.stub.Calls("torrents/removeCategories"))
	require.Equal(t, []endedProxyShares{{
		hashes:    []infohash.Hash{mustHash(t, proxyHashB)},
		change:    qbittorrent.TorrentChangeMove,
		stubCalls: 1,
	}}, ender.ended)
}

func TestProxyCategoryGateRejectsUncheckedTorrentListWith503(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	ender := &fakeProxyShareEnder{active: true, stub: r.stub, endpoint: "torrents/removeCategories"}
	r.handler.syncManager.SetShareEnder(ender)
	r.stub.Close()

	rec := r.post(r.handler.handleRemoveCategories, "torrents/removeCategories", "categories=tv")
	require.Equal(t, http.StatusServiceUnavailable, rec.Code)
	require.Zero(t, r.stub.Calls("torrents/removeCategories"))
	require.Empty(t, ender.ended)
}
