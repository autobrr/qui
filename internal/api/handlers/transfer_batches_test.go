// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
)

func TestTheBatchRoutesStartAndReportATransferBatch(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "transfer-batches")
	store, err := transfer.NewStore(t.Context(), db)
	require.NoError(t, err)
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	pool, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	svc := transfer.NewService(t.Context(), transfer.Deps{Store: store, Instances: instances, Sync: qbittorrent.NewSyncManager(pool, nil)})
	t.Cleanup(func() { require.NoError(t, svc.Close(context.Background())) })
	router := chi.NewRouter()
	NewTransfersHandler(svc, store, nil, nil).Routes(router)

	call := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		return rec
	}
	a, b, c := strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40)

	rec := call(http.MethodPost, "/batches", `{"sourceInstanceId":7,"targetInstanceId":8,"selectAll":true,"instanceIds":[7,9]}`)
	require.Equal(t, http.StatusBadRequest, rec.Code, "a Select all over two instances")
	require.Contains(t, rec.Body.String(), "one instance")
	for _, ids := range []string{`"sourceInstanceId":0,"targetInstanceId":8`, `"sourceInstanceId":7,"targetInstanceId":0`} {
		rec = call(http.MethodPost, "/batches", `{`+ids+`,"hashes":["`+a+`"]}`)
		require.Equal(t, http.StatusBadRequest, rec.Code, ids)
		require.Contains(t, rec.Body.String(), "sourceInstanceId and targetInstanceId are required", ids)
	}
	rec = call(http.MethodPost, "/batches", `{"sourceInstanceId":7,"targetInstanceId":8,"hashes":[]}`)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())

	rec = call(http.MethodPost, "/batches", `{"sourceInstanceId":7,"targetInstanceId":8,"hashes":["`+a+`"],`+
		`"targets":[{"instanceId":7,"hash":"`+b+`"},{"instanceId":9,"hash":"`+c+`"}]}`)
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	var started transferBatch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &started))
	require.Equal(t, 2, started.Total, "the torrent of instance 9 is not in the batch of instance 7")
	svc.Wait()

	rec = call(http.MethodGet, "/batches", "")
	require.Equal(t, http.StatusOK, rec.Code)
	var list transferBatchList
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &list))
	require.Len(t, list.Batches, 1)
	require.Equal(t, svc.Boot(), list.Boot)
	rec = call(http.MethodGet, "/?filter=active", "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var transfers transferListResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &transfers))
	require.Equal(t, []int64{started.ID}, transfers.BatchIDs, "a page that does not read the batches learns of a new batch from the Transfers list")
	ended := list.Batches[0]
	require.False(t, ended.Running)
	require.NotNil(t, ended.EndedAt)
	require.Equal(t, 2, ended.Planned)
	require.Equal(t, []transferBatchSkip{{Kind: "refused", Reason: "Instance 7 does not exist.", Torrents: 2}}, ended.Skipped)

	require.Equal(t, http.StatusNotFound, call(http.MethodPost, "/batches/99/stop", "").Code)
	require.Equal(t, http.StatusNoContent, call(http.MethodDelete, "/batches/"+strconv.FormatInt(started.ID, 10), "").Code)
	rec = call(http.MethodGet, "/batches", "")
	require.JSONEq(t, `{"boot":`+strconv.FormatInt(svc.Boot(), 10)+`,"batches":[]}`, rec.Body.String())
	rec = call(http.MethodGet, "/?filter=active", "")
	require.Contains(t, rec.Body.String(), `"batchIds":[]`)
}

type selectAllRig struct {
	t         *testing.T
	srcDir    string
	src, dst  *qbtstub.Server
	instances *models.InstanceStore
	store     *transfer.Store
	svc       *transfer.Service
	sync      *qbittorrent.SyncManager
	router    chi.Router
	source    *models.Instance
	target    *models.Instance
}

func newSelectAllRig(t *testing.T) *selectAllRig {
	t.Helper()
	db := testdb.NewMigratedSQLite(t, "transfer-batches-select-all")
	store, err := transfer.NewStore(t.Context(), db)
	require.NoError(t, err)
	instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	pool, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	sync := qbittorrent.NewSyncManager(pool, nil)
	files := fsops.NewPool(instances, local.NewBackend())
	settings, err := models.NewCrossSeedStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	groups := crossseed.NewService(crossseed.Parts{Instances: instances, Sync: sync, Settings: settings, BackendPool: files, MetadataTransport: testutil.NoNetwork{}})
	svc := transfer.NewService(t.Context(), transfer.Deps{Store: store, Instances: instances, Sync: sync, Files: files, Groups: groups,
		Config: transfer.Config{Polls: 20, CheckPolls: 20, PollInterval: time.Millisecond, Reconnects: 20, ReconnectWait: time.Millisecond, PeerPolls: 3}})
	t.Cleanup(func() { require.NoError(t, svc.Close(context.Background())) })
	router := chi.NewRouter()
	NewTransfersHandler(svc, store, nil, sync).Routes(router)

	srcDir, dstDir := t.TempDir(), t.TempDir()
	src, dst := qbtstub.New(t, srcDir), qbtstub.New(t, dstDir)
	source, err := instances.Create(t.Context(), "seedbox", src.URL, "", "", nil, nil, false, new(true))
	require.NoError(t, err)
	target, err := instances.Create(t.Context(), "homelab", dst.URL, "", "", nil, nil, false, new(true))
	require.NoError(t, err)
	return &selectAllRig{t: t, srcDir: srcDir, src: src, dst: dst, instances: instances, store: store, svc: svc, sync: sync, router: router,
		source: source, target: target}
}

func (r *selectAllRig) synced() {
	r.t.Helper()
	_, err := r.sync.ListTorrents(r.t.Context(), qbittorrent.TorrentListView{InstanceID: r.source.ID})
	require.NoError(r.t, err)
	r.sync.SetCopyGroups(qbittorrent.NewCopyGroups(map[int]map[string]uint64{}, nil, []int{r.source.ID}))
}

func (r *selectAllRig) post(path, body string) *httptest.ResponseRecorder {
	r.t.Helper()
	rec := httptest.NewRecorder()
	r.router.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
	return rec
}

func TestABatchFromSelectAllStartsATransferForEachTorrentOfTheFilter(t *testing.T) {
	r := newSelectAllRig(t)
	srcDir, src, dst, store, svc, source, target := r.srcDir, r.src, r.dst, r.store, r.svc, r.source, r.target
	seed := func(i int, category string) string {
		name := fmt.Sprintf("Harbor.Light.%d.1080p.WEB-GRP", 2001+i)
		data := []byte(strings.Repeat(name, 4))
		require.NoError(t, os.MkdirAll(filepath.Join(srcDir, name), 0o755))
		require.NoError(t, os.WriteFile(filepath.Join(srcDir, name, "movie.mkv"), data, 0o600))
		torrent, _ := qbtstub.NewContentTorrent(t, name, 16, qbtstub.ContentFile{Path: "movie.mkv", Data: data})
		hash := src.Seed(torrent, srcDir)
		src.Edit(hash, func(t *qbtstub.Torrent) { t.Category = category })
		return hash
	}
	films := []string{seed(0, "films"), seed(1, "films"), seed(2, "films"), seed(3, "films"), seed(4, "films")}
	other := seed(5, "shows")
	helper := films[2]
	helperHash, err := infohash.Parse(helper)
	require.NoError(t, err)
	require.NoError(t, store.RegisterHelper(t.Context(), transfer.Helper{InstanceID: source.ID, Hash: helperHash, Random: []byte("salt"),
		Owner: transfer.OwnerShare, OwnerID: 1}))
	r.synced()
	call := r.post
	selectAll := func(sourceID int) string {
		return fmt.Sprintf(`{"sourceInstanceId":%d,"targetInstanceId":%d,"selectAll":true,"hashes":[],"filters":{"categories":["films"]},`+
			`"excludeHashes":["%s","%s"]}`, sourceID, target.ID, films[3], films[4])
	}

	rec := call("/batches/summary", selectAll(source.ID))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var summary transferBatchSummary
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &summary))
	require.Equal(t, 3, summary.Torrents, "the filter less the two excluded torrents, also the rows that the browser did not load")
	require.True(t, summary.BytesKnown)
	require.Equal(t, int64(3*4*len("Harbor.Light.2001.1080p.WEB-GRP")), summary.Bytes)

	rec = call("/batches", selectAll(source.ID))
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	svc.Wait()
	batches := svc.Batches()
	require.Len(t, batches, 1)
	require.Equal(t, 3, batches[0].Total)
	require.Equal(t, 2, batches[0].Started)
	require.Equal(t, []transfer.Skip{{Kind: transfer.SkipRefused, Reason: "qui added this torrent for a Transfer or a Share.", Torrents: 1}}, batches[0].Skipped)
	list, err := store.List(t.Context(), transfer.Filters[""], 100, 0)
	require.NoError(t, err)
	moved := make([]string, 0, len(list.Rows))
	for _, row := range list.Rows {
		moved = append(moved, row.Hash)
	}
	require.ElementsMatch(t, []string{films[0], films[1]}, moved)
	require.False(t, dst.Has(helper))
	require.False(t, dst.Has(other))

	unreachable, err := r.instances.Create(t.Context(), "offline", "http://127.0.0.1:1", "", "", nil, nil, false, new(true))
	require.NoError(t, err)
	rec = call("/batches", selectAll(unreachable.ID))
	require.Equal(t, http.StatusServiceUnavailable, rec.Code, rec.Body.String())
	svc.Wait()
	require.Len(t, svc.Batches(), 1, "no batch starts")
	after, err := store.List(t.Context(), transfer.Filters[""], 100, 0)
	require.NoError(t, err)
	require.Len(t, after.Rows, len(list.Rows), "no Transfer starts")
}

func TestABatchFromSelectAllTakesSeveralThousandTorrents(t *testing.T) {
	r := newSelectAllRig(t)
	const count = 3000
	held := &transfer.Record{Kind: transfer.KindTransfer, State: transfer.StateFailed, StartedBy: transfer.StartedByUser,
		RetryAt: time.Now().Add(365 * 24 * time.Hour), SourceInstanceID: r.source.ID, TargetInstanceID: r.target.ID}
	for i := range count {
		data, hash := qbtstub.NewContentTorrent(t, fmt.Sprintf("Quiet.Harbor.%04d.1080p.WEB-GRP", i), 16,
			qbtstub.ContentFile{Path: "movie.mkv", Data: []byte(strconv.Itoa(i))})
		r.src.Seed(data, r.srcDir)
		id, err := infohash.Parse(hash)
		require.NoError(t, err)
		held.Members = append(held.Members, transfer.Member{Hash: id, Name: "held", SourceSavePath: r.srcDir, TargetInstanceID: r.target.ID})
	}
	require.NoError(t, r.store.Create(t.Context(), held))
	r.synced()

	rec := r.post("/batches", fmt.Sprintf(`{"sourceInstanceId":%d,"targetInstanceId":%d,"selectAll":true,"hashes":[]}`, r.source.ID, r.target.ID))
	require.Equal(t, http.StatusAccepted, rec.Code, rec.Body.String())
	r.svc.Wait()

	batches := r.svc.Batches()
	require.Len(t, batches, 1)
	require.Equal(t, count, batches[0].Total, "Select all has no limit on the count")
	require.Equal(t, count, batches[0].Planned)
	require.False(t, batches[0].Running)
	require.Equal(t, []transfer.Skip{{Kind: transfer.SkipHeld, Reason: "Another Transfer holds the torrent.", Torrents: count}}, batches[0].Skipped)
}
