// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package proxy

import (
	"bytes"
	"net/http"
	"strings"
	"testing"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	heldV1   = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"
	heldV2   = "d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4"
	helperV1 = "c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3"
	freeHash = "9999999999999999999999999999999999999999"
	goneHash = "7777777777777777777777777777777777777777"
)

type heldWrite struct {
	endpoint string
	handle   func(*Handler) http.HandlerFunc
	body     string
}

func heldWrites() []heldWrite {
	return []heldWrite{
		{"torrents/setLocation", func(h *Handler) http.HandlerFunc { return h.handleSetLocation }, "hashes=%s&location={dir}"},
		{"torrents/delete", func(h *Handler) http.HandlerFunc { return h.handleDeleteTorrents }, "hashes=%s&deleteFiles=false"},
		{"torrents/delete", func(h *Handler) http.HandlerFunc { return h.handleDeleteTorrents }, "hashes=%s&deleteFiles=true"},
		{"torrents/setCategory", func(h *Handler) http.HandlerFunc { return h.handleSetCategory }, "hashes=%s&category=movies"},
		{"torrents/setAutoManagement", func(h *Handler) http.HandlerFunc { return h.handleSetAutoManagement }, "hashes=%s&enable=true"},
		{"torrents/setAutoManagement", func(h *Handler) http.HandlerFunc { return h.handleSetAutoManagement }, "hashes=%s&enable=false"},
		{"torrents/setSavePath", func(h *Handler) http.HandlerFunc { return h.handleSetSavePath }, "id=%s&path={dir}"},
		{"torrents/setDownloadPath", func(h *Handler) http.HandlerFunc { return h.handleSetDownloadPath }, "id=%s&path={dir}"},
		{"torrents/rename", func(h *Handler) http.HandlerFunc { return h.handleRenameTorrent }, "hash=%s&name=New"},
		{"torrents/renameFile", func(h *Handler) http.HandlerFunc { return h.handleRenameFile }, "hash=%s&oldPath=Show.S01E01.mkv&newPath=b.mkv"},
		{"torrents/renameFolder", func(h *Handler) http.HandlerFunc { return h.handleRenameFolder }, "hash=%s&oldPath=a&newPath=b"},
		{"torrents/filePrio", func(h *Handler) http.HandlerFunc { return h.handleFilePrio }, "hash=%s&id=0&priority=0"},
	}
}

func (w heldWrite) send(r *proxyRig, hashes string) (int, string) {
	body := strings.NewReplacer("%s", hashes, "{dir}", r.p("torrents/movies")).Replace(w.body)
	rec := r.post(w.handle(r.handler), w.endpoint, body)
	return rec.Code, rec.Body.String()
}

func newHeldProxyRig(t *testing.T) *proxyRig {
	t.Helper()
	r := newProxyRigWorker(t, false)
	held := r.perRelease(heldV1, "tv")
	held.InfohashV1, held.InfohashV2, held.AutoTMM = heldV1, heldV2, true
	free := r.perRelease(freeHash, "tv")
	free.Files = append(free.Files, "a/clip.mkv")
	r.add(held, r.perRelease(helperV1, ""), free)

	store, err := transfer.NewStore(t.Context(), r.db)
	require.NoError(t, err)
	require.NoError(t, store.Create(t.Context(), &transfer.Record{
		Kind: transfer.KindTransfer, State: "copying", StartedBy: transfer.StartedByUser,
		SourceInstanceID: r.instanceID, TargetInstanceID: r.instanceID + 1,
		Members: []transfer.Member{{Hash: mustHash(t, heldV2), SourceSavePath: "/src", TargetInstanceID: r.instanceID + 1}},
	}))
	require.NoError(t, store.RegisterHelper(t.Context(), transfer.Helper{
		InstanceID: r.instanceID, Hash: mustHash(t, helperV1), Random: []byte("salt"), Owner: transfer.OwnerShare, OwnerID: 1,
	}))
	r.handler.syncManager.SetHolds(store)
	return r
}

func mustHash(t *testing.T, s string) infohash.Hash {
	t.Helper()
	hash, err := infohash.Parse(s)
	require.NoError(t, err)
	return hash
}

func TestProxyRefusesWritesToAHeldTorrentByEveryHash(t *testing.T) {
	t.Parallel()
	names := map[string]string{
		"claimed v2":      heldV2,
		"v1":              heldV1,
		"uppercase v1":    strings.ToUpper(heldV1),
		"all":             "all",
		"free and held":   freeHash + "|" + heldV1,
		"helper":          helperV1,
		"gone and helper": goneHash + "|" + helperV1,
	}
	for _, write := range heldWrites() {
		t.Run(write.endpoint+"?"+write.body, func(t *testing.T) {
			t.Parallel()
			r := newHeldProxyRig(t)
			for name, hashes := range names {
				code, body := write.send(r, hashes)

				require.Equal(t, http.StatusConflict, code, name)
				require.Contains(t, []string{"a Transfer holds this torrent\n", "qui added this torrent for a Transfer or a Share\n"}, body, name)
			}
			require.Zero(t, r.stub.Calls(write.endpoint), "qBittorrent gets no refused write")
		})
	}
}

func TestProxyForwardsWritesToATorrentThatNothingHolds(t *testing.T) {
	t.Parallel()
	for _, write := range heldWrites() {
		t.Run(write.endpoint+"?"+write.body, func(t *testing.T) {
			t.Parallel()
			r := newHeldProxyRig(t)

			code, body := write.send(r, freeHash)
			require.NotContains(t, []int{http.StatusConflict, http.StatusServiceUnavailable}, code, body)
			require.Equal(t, 1, r.stub.Calls(write.endpoint))

			code, body = write.send(r, goneHash)
			require.NotContains(t, []int{http.StatusConflict, http.StatusServiceUnavailable}, code, body)
			require.Equal(t, 2, r.stub.Calls(write.endpoint), "a torrent that a fresh sync does not find counts as free")
		})
	}
}

func TestProxyReadsNoMaindataWhenNothingIsHeldOnTheInstance(t *testing.T) {
	t.Parallel()
	r := newProxyRigWorker(t, false)
	r.add(r.perRelease(freeHash, "tv"))
	store, err := transfer.NewStore(t.Context(), r.db)
	require.NoError(t, err)
	require.NoError(t, store.RegisterHelper(t.Context(), transfer.Helper{
		InstanceID: r.instanceID + 1, Hash: mustHash(t, freeHash), Random: []byte("salt"), Owner: transfer.OwnerShare, OwnerID: 1,
	}))
	r.handler.syncManager.SetHolds(store)
	reads := r.stub.Calls("sync/maindata")

	rec := r.post(r.handler.handleSetLocation, "torrents/setLocation", "hashes=all&location="+r.p("torrents/movies"))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, 1, r.stub.Calls("torrents/setLocation"))
	require.Equal(t, reads, r.stub.Calls("sync/maindata"))
}

func TestProxyRefusesWithA503WhenTheSyncFails(t *testing.T) {
	t.Parallel()
	r := newHeldProxyRig(t)
	r.stub.FailSyncs = r.stub.Syncs() + 100

	for _, hashes := range []string{goneHash, "all"} {
		rec := r.post(r.handler.handleSetLocation, "torrents/setLocation", "hashes="+hashes+"&location="+r.p("torrents/movies"))

		require.Equal(t, http.StatusServiceUnavailable, rec.Code, hashes)
	}
	require.Zero(t, r.stub.Calls("torrents/setLocation"))
}

func TestProxyRefusesACategoryChangeThatMovesAHeldTorrent(t *testing.T) {
	t.Parallel()
	r := newHeldProxyRig(t)

	refused := []struct {
		handle   http.HandlerFunc
		endpoint string
		body     string
	}{
		{r.handler.handleEditCategory, "torrents/editCategory", "category=tv&savePath=tv2"},
		{r.handler.handleEditCategory, "torrents/editCategory", "category=tv&downloadPathEnabled=true&downloadPath=dl"},
		{r.handler.handleRemoveCategories, "torrents/removeCategories", "categories=movies%0Atv"},
	}
	for _, req := range refused {
		rec := r.post(req.handle, req.endpoint, req.body)

		require.Equal(t, http.StatusConflict, rec.Code, req.body)
		require.Zero(t, r.stub.Calls(req.endpoint), req.body)
	}

	for i, body := range []string{"category=movies&savePath=" + r.p("torrents/movies2"), "category=tv&ratioLimit=2"} {
		r.post(r.handler.handleEditCategory, "torrents/editCategory", body)
		require.Equal(t, i+1, r.stub.Calls("torrents/editCategory"), body)
	}
	rec := r.post(r.handler.handleRemoveCategories, "torrents/removeCategories", "categories=movies")
	require.NotEqual(t, http.StatusConflict, rec.Code)
	require.Equal(t, 1, r.stub.Calls("torrents/removeCategories"))
}

func TestProxyRefusesToRemoveTheCategoryOfAHeldTorrentWithAutoTMMOff(t *testing.T) {
	t.Parallel()
	r := newHeldProxyRig(t)
	r.stub.Edit(heldV1, func(torrent *qbtstub.Torrent) { torrent.AutoTMM = false })

	rec := r.post(r.handler.handleRemoveCategories, "torrents/removeCategories", "categories=tv")
	require.Equal(t, http.StatusConflict, rec.Code)
	require.Zero(t, r.stub.Calls("torrents/removeCategories"))

	r.post(r.handler.handleEditCategory, "torrents/editCategory", "category=tv&savePath="+r.p("torrents/tv2"))
	require.Equal(t, 1, r.stub.Calls("torrents/editCategory"), "a new category path moves no torrent in manual mode")
}

func TestProxyRefusesAMultipartWriteToAHeldTorrent(t *testing.T) {
	t.Parallel()
	r := newHeldProxyRig(t)
	body := "--rig\r\nContent-Disposition: form-data; name=\"hashes\"\r\n\r\n" + heldV1 + "\r\n" +
		"--rig\r\nContent-Disposition: form-data; name=\"location\"\r\n\r\n" + r.p("torrents/movies") + "\r\n--rig--\r\n"

	rec := r.postAs(r.handler.handleSetLocation, "torrents/setLocation", "multipart/form-data; boundary=rig", body)

	require.Equal(t, http.StatusConflict, rec.Code)
	require.Zero(t, r.stub.Calls("torrents/setLocation"))
}

func TestProxyLogsNoClientKeyForARefusedWrite(t *testing.T) {
	var logs bytes.Buffer
	previous := log.Logger
	log.Logger = zerolog.New(&logs)
	t.Cleanup(func() { log.Logger = previous })
	r := newHeldProxyRig(t)

	codes := []int{
		r.post(r.handler.handleSetLocation, "torrents/setLocation", "hashes="+heldV1+"&location="+r.p("torrents/movies")).Code,
		r.postAs(r.handler.handleSetLocation, "torrents/setLocation", "multipart/form-data; boundary=rig", "not multipart").Code,
		r.post(r.handler.handleRenameTorrent, "torrents/rename", strings.Repeat("a", 10<<20+1)).Code,
		r.post(r.handler.handleSetCategory, "torrents/setCategory", strings.Repeat("a", 10<<20+1)).Code,
	}

	require.Equal(t, []int{http.StatusConflict, http.StatusBadRequest, http.StatusInternalServerError, http.StatusInternalServerError}, codes)
	require.Equal(t, 2, strings.Count(logs.String(), "Failed to read request body"))
	for _, msg := range []string{"Refused a proxied write to a torrent", "Refused a proxied write that qui cannot read", "Failed to read request body"} {
		require.Contains(t, logs.String(), msg)
	}
	require.Contains(t, logs.String(), `"path":"/proxy/REDACTED/api/v2/torrents/`)
	require.NotContains(t, logs.String(), "test-key")
}
