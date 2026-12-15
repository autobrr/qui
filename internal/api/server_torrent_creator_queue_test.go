// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestTorrentCreatorAPIKeyUsesOnlyQBittorrentHost(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	output := filepath.Join(dir, "output.torrent")
	require.NoError(t, os.WriteFile(source, []byte("feature"), 0o600))
	requests := make(chan url.Values, 2)
	client := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/webapiVersion":
			_, _ = io.WriteString(w, "2.16.0")
		case "/api/v2/app/version":
			_, _ = io.WriteString(w, "v5.2.0")
		case "/api/v2/sync/maindata":
			_, _ = io.WriteString(w, `{"rid":1,"full_update":true}`)
		case "/api/v2/torrentcreator/addTask":
			if err := r.ParseForm(); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			requests <- r.PostForm
			_, _ = io.WriteString(w, `{"taskID":"remote"}`)
		case "/api/v2/torrentcreator/status":
			_, _ = io.WriteString(w, `[{"taskID":"remote","status":"Finished"}]`)
		case "/api/v2/torrentcreator/torrentFile":
			_, _ = io.WriteString(w, "remote artifact")
		default:
			_, _ = io.WriteString(w, `{}`)
		}
	}))
	t.Cleanup(client.Close)
	rig := newPermissionRig(t)
	instance := creatorAddInstance(t, rig, "allowed", client.URL, true)
	other := creatorAddInstance(t, rig, "outside scope", client.URL, true)
	path := fmt.Sprintf("/api/instances/%d/torrent-creator", instance.ID)
	key := newUsedAPIKey(t, rig.authDB, "restricted", []models.Permission{{Area: models.AreaTorrents, Level: models.LevelWrite}}, []int{instance.ID})

	for _, tc := range []struct {
		host string
		code int
	}{
		{"qui", http.StatusForbidden},
		{"", http.StatusCreated},
		{"qbittorrent", http.StatusCreated},
	} {
		body, err := json.Marshal(qbittorrent.CreatorParams{
			SourceHost: tc.host,
			SourcePath: source, TorrentFilePath: output, StartSeeding: new(false),
		})
		require.NoError(t, err)
		code, raw := rig.sendBody(t, http.MethodPost, path, key, nil, string(body))
		require.Equal(t, tc.code, code, raw)
		if code == http.StatusCreated {
			require.JSONEq(t, `{"taskID":"remote"}`, raw)
			require.Len(t, requests, 1)
			form := <-requests
			require.Equal(t, source, form.Get("sourcePath"))
			require.Equal(t, output, form.Get("torrentFilePath"))
		} else {
			require.Empty(t, requests)
			require.Contains(t, raw, "requires the web UI")
		}
	}
	require.NoFileExists(t, output)
	code, _ := rig.send(t, http.MethodGet, fmt.Sprintf("/api/instances/%d/torrent-creator/status", other.ID), key, nil)
	require.Equal(t, http.StatusForbidden, code)

	browser := rig.sessionCookie(t)
	localID := creatorSubmit(t, rig, path, browser, map[string]any{"sourcePath": source, "startSeeding": false})
	require.Equal(t, "mkbrr", creatorFinished(t, rig, path, browser, localID).Engine)

	code, raw := rig.send(t, http.MethodGet, path+"/status", key, nil)
	require.Equal(t, http.StatusOK, code, raw)
	require.Contains(t, raw, `"taskID":"remote"`)
	require.NotContains(t, raw, localID)
	code, raw = rig.send(t, http.MethodGet, path+"/status?engine=mkbrr", key, nil)
	require.Equal(t, http.StatusOK, code, raw)
	require.JSONEq(t, `[]`, raw)
	for _, tc := range []struct{ method, target string }{
		{http.MethodGet, "/status?taskID=" + localID},
		{http.MethodGet, "/" + localID + "/file"},
		{http.MethodDelete, "/" + localID},
	} {
		code, raw = rig.send(t, tc.method, path+tc.target, key, nil)
		require.Equal(t, http.StatusNotFound, code, raw)
	}
	_, info, _ := creatorDownload(t, rig, path+"/"+localID+"/file", browser)
	require.Equal(t, "feature.mkv", info.Name)
	code, raw = rig.send(t, http.MethodGet, path+"/remote/file", key, nil)
	require.Equal(t, http.StatusOK, code, raw)
	require.Equal(t, "remote artifact", raw)
}

func TestTorrentCreatorKeepsDownloadsAcrossEndpointChangesAndDisablement(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("source contents"), 0o600))
	original := qbtstub.New(t, dir)
	replacement := qbtstub.New(t, dir)
	rig := newPermissionRig(t)
	instance := creatorAddInstance(t, rig, "selected", original.URL, false)
	path := fmt.Sprintf("/api/instances/%d/torrent-creator", instance.ID)
	browser := rig.sessionCookie(t)

	started, release := make(chan struct{}), make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	t.Cleanup(unblock)
	gate := sync.OnceFunc(func() {
		close(started)
		<-release
	})
	original.SetOnAdd(func(string) { gate() })
	first := creatorSubmit(t, rig, path, browser, map[string]any{"sourcePath": source, "sourceHost": "qui"})
	select {
	case <-started:
	case <-time.After(10 * time.Second):
		t.Fatal("first job did not reach the add gate")
	}

	const announce = "https://tracker.example.invalid/test-credential/announce"
	second := creatorSubmit(t, rig, path, browser, map[string]any{
		"sourcePath": source, "sourceHost": "qui", "trackers": []string{announce},
	})
	require.Equal(t, "Queued", creatorStatus(t, rig, path, browser, second).Status)
	_, err := rig.deps.InstanceStore.Update(t.Context(), instance.ID, instance.Name, replacement.URL, "user", "pass", nil, nil, nil)
	require.NoError(t, err)
	rig.deps.ClientPool.RemoveClient(instance.ID)
	unblock()

	require.Empty(t, creatorFinished(t, rig, path, browser, first).Warnings)
	result := creatorFinished(t, rig, path, browser, second)
	require.Equal(t, []qbittorrent.CreatorWarning{{Code: "endpointChanged"}}, result.Warnings)
	require.Empty(t, replacement.LastParams("torrents/add"))
	mi, _, _ := creatorDownload(t, rig, path+"/"+second+"/file", browser)
	require.Equal(t, announce, mi.Announce)

	statusPath := fmt.Sprintf("/api/instances/%d/status", instance.ID)
	status, body := rig.sendBody(t, http.MethodPut, statusPath, "", browser, `{"isActive":false}`)
	require.Equal(t, http.StatusOK, status, body)
	_, err = rig.deps.SyncManager.GetTorrentCreationFile(t.Context(), instance.ID, second, 0, true)
	require.ErrorIs(t, err, qbittorrent.ErrInstanceDisabled)
	status, body = rig.sendBody(t, http.MethodPut, statusPath, "", browser, `{"isActive":true}`)
	require.Equal(t, http.StatusOK, status, body)
	mi, _, _ = creatorDownload(t, rig, path+"/"+second+"/file", browser)
	require.Equal(t, announce, mi.Announce)
}

func TestTorrentCreatorKeepsRenamedSingleFileTorrentForDownload(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("source contents"), 0o600))
	client := qbtstub.New(t, dir)
	rig, path, browser := creatorTestRig(t, client.URL, false)
	id := creatorSubmit(t, rig, path, browser, map[string]any{
		"sourcePath": source, "sourceHost": "qui", "name": "renamed.mkv",
	})
	require.Equal(t, []qbittorrent.CreatorWarning{{Code: "renamedFile"}}, creatorFinished(t, rig, path, browser, id).Warnings)
	require.Empty(t, client.LastParams("torrents/add"))
	_, info, _ := creatorDownload(t, rig, path+"/"+id+"/file", browser)
	require.Equal(t, "renamed.mkv", info.Name)
}

func TestTorrentCreatorPerJobAuthorizationAndQueueIsolation(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	payload := []byte("auth-isolation")
	require.NoError(t, os.WriteFile(source, payload, 0o600))
	expectedPieces := metainfo.HashBytes(payload).Bytes()
	goodTorrent := creatorBuildTorrent(t, metainfo.Info{
		Name: "feature.mkv", PieceLength: 32 << 10, Length: int64(len(payload)), Pieces: expectedPieces,
	})

	runQueuedPair := func(t *testing.T, firstUnrestricted, secondUnrestricted bool) {
		t.Helper()
		selectedStub := qbtstub.New(t, dir)
		selectedStub.WebAPIVersion = "2.10.4"
		peerStub := qbtstub.New(t, dir)
		peerStub.WebAPIVersion = "2.10.4"
		peerStub.Seed(goodTorrent, dir)

		rig := newPermissionRig(t)
		selected := creatorAddInstance(t, rig, "selected", selectedStub.URL, false)
		creatorAddInstance(t, rig, "peer", peerStub.URL, true)
		path := fmt.Sprintf("/api/instances/%d/torrent-creator", selected.ID)
		browser := rig.sessionCookie(t)
		submit := func(unrestricted, seed bool) string {
			t.Helper()
			job, err := rig.deps.SyncManager.CreateTorrent(t.Context(), selected.ID, qbittorrent.CreatorParams{
				SourceHost: "qui", Entropy: seed,
				SourcePath: source, StartSeeding: &seed,
			}, true, func(id int) bool { return unrestricted || id == selected.ID })
			require.NoError(t, err)
			return job.TaskID
		}

		started := make(chan struct{})
		release := make(chan struct{})
		unblock := sync.OnceFunc(func() { close(release) })
		gate := sync.OnceFunc(func() {
			close(started)
			<-release
		})
		selectedStub.OnAdd = func(string) { gate() }
		t.Cleanup(unblock)

		firstID := submit(firstUnrestricted, true)
		select {
		case <-started:
		case <-time.After(10 * time.Second):
			unblock()
			t.Fatalf("first job did not reach add gate: %+v", creatorStatus(t, rig, path, browser, firstID))
		}
		secondID := submit(secondUnrestricted, false)
		require.Equal(t, "Queued", creatorStatus(t, rig, path, browser, secondID).Status)
		require.Equal(t, "finishing", creatorStatus(t, rig, path, browser, firstID).Phase)
		unblock()

		firstRes := creatorFinished(t, rig, path, browser, firstID)
		secondRes := creatorFinished(t, rig, path, browser, secondID)
		require.Empty(t, firstRes.Phase)
		require.Equal(t, firstUnrestricted, firstRes.Artifacts[0].Reused)
		require.Equal(t, secondUnrestricted, secondRes.Artifacts[0].Reused)
		_, firstInfo, _ := creatorDownload(t, rig, path+"/"+firstID+"/file", browser)
		_, secondInfo, _ := creatorDownload(t, rig, path+"/"+secondID+"/file", browser)
		require.Equal(t, expectedPieces, firstInfo.Pieces)
		require.Equal(t, expectedPieces, secondInfo.Pieces)
	}

	t.Run("unrestricted then restricted", func(t *testing.T) {
		runQueuedPair(t, true, false)
	})
	t.Run("restricted then unrestricted", func(t *testing.T) {
		runQueuedPair(t, false, true)
	})

	t.Run("inaccessible peer cannot conflict accessible candidate", func(t *testing.T) {
		selStub := qbtstub.New(t, dir)
		selStub.WebAPIVersion = "2.10.4"
		selStub.Seed(goodTorrent, dir)

		conflictStub := qbtstub.New(t, dir)
		conflictStub.WebAPIVersion = "2.10.4"
		var conflictSyncs atomic.Int32
		conflictStub.OnSync = func() { conflictSyncs.Add(1) }
		conflictStub.Seed(creatorBuildTorrent(t, metainfo.Info{
			Name: "feature.mkv", PieceLength: 32 << 10, Length: int64(len(payload)),
			Pieces: metainfo.HashBytes([]byte("stale-conflict")).Bytes(),
		}), dir)

		rig3 := newPermissionRig(t)
		sel3 := creatorAddInstance(t, rig3, "selected", selStub.URL, true)
		creatorAddInstance(t, rig3, "inaccessible-conflict", conflictStub.URL, true)
		path3 := fmt.Sprintf("/api/instances/%d/torrent-creator", sel3.ID)
		browser := rig3.sessionCookie(t)
		job, err := rig3.deps.SyncManager.CreateTorrent(t.Context(), sel3.ID, qbittorrent.CreatorParams{
			SourcePath: source, StartSeeding: new(false),
		}, true, func(id int) bool { return id == sel3.ID })
		require.NoError(t, err)
		restrictedID := job.TaskID
		require.True(t, creatorFinished(t, rig3, path3, browser, restrictedID).Artifacts[0].Reused)
		require.Zero(t, conflictSyncs.Load(), "inaccessible peer must not be queried")

		unrestrictedID := creatorSubmit(t, rig3, path3, browser, map[string]any{"sourcePath": source, "startSeeding": false})
		require.False(t, creatorFinished(t, rig3, path3, browser, unrestrictedID).Artifacts[0].Reused)
		_, info, _ := creatorDownload(t, rig3, path3+"/"+unrestrictedID+"/file", browser)
		require.Equal(t, expectedPieces, info.Pieces)
	})
}

func TestTorrentCreatorCrossPeerConflictsAndFailureIsolation(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	payload := []byte("current-bytes!")
	require.NoError(t, os.WriteFile(source, payload, 0o600))
	goodPieces := metainfo.HashBytes(payload).Bytes()
	goodTorrent := creatorBuildTorrent(t, metainfo.Info{
		Name: "feature.mkv", PieceLength: 32 << 10, Length: int64(len(payload)), Pieces: goodPieces,
	})
	staleTorrent := creatorBuildTorrent(t, metainfo.Info{
		Name: "feature.mkv", PieceLength: 32 << 10, Length: int64(len(payload)), Pieces: metainfo.HashBytes([]byte("outdated-data!")).Bytes(),
	})

	t.Run("cross-peer conflict is order-independent", func(t *testing.T) {
		stubA := qbtstub.New(t, dir)
		stubA.WebAPIVersion = "2.10.4"
		stubA.Seed(staleTorrent, dir)

		stubB := qbtstub.New(t, dir)
		stubB.WebAPIVersion = "2.10.4"
		stubB.Seed(goodTorrent, dir)

		rig := newPermissionRig(t)
		instA := creatorAddInstance(t, rig, "a-stale", stubA.URL, true)
		instB := creatorAddInstance(t, rig, "b-good", stubB.URL, true)
		browser := rig.sessionCookie(t)

		for _, id := range []int{instA.ID, instB.ID} {
			path := fmt.Sprintf("/api/instances/%d/torrent-creator", id)
			taskID := creatorSubmit(t, rig, path, browser, map[string]any{"sourcePath": source, "startSeeding": false})
			res := creatorFinished(t, rig, path, browser, taskID)
			require.False(t, res.Artifacts[0].Reused)
			_, info, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
			require.Equal(t, goodPieces, info.Pieces)
		}
	})

	t.Run("failing malformed spoofed and slow peers do not block healthy peer", func(t *testing.T) {
		selectedStub := qbtstub.New(t, dir)
		selectedStub.WebAPIVersion = "2.10.4"

		failingStub := qbtstub.New(t, dir)
		failingStub.WebAPIVersion = "2.10.4"
		failingStub.FailSyncs = 10

		const corruptHash = "abcdef0123456789abcdef0123456789abcdef01"
		const spoofedHash = "fedcba9876543210fedcba9876543210fedcba98"
		malformedSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v2/auth/login":
				_, _ = io.WriteString(w, "Ok.")
			case "/api/v2/app/webapiVersion":
				_, _ = io.WriteString(w, "2.10.4")
			case "/api/v2/app/version":
				_, _ = io.WriteString(w, "v4.6.5")
			case "/api/v2/sync/maindata":
				body, _ := json.Marshal(map[string]any{
					"rid": 1, "full_update": true,
					"torrents": map[string]any{
						corruptHash: map[string]any{"name": "feature.mkv", "content_path": source, "progress": 1.0, "amount_left": 0, "size": len(payload)},
						spoofedHash: map[string]any{"name": "feature.mkv", "content_path": source, "progress": 1.0, "amount_left": 0, "size": len(payload)},
					},
				})
				_, _ = w.Write(body)
			case "/api/v2/torrents/export":
				if r.URL.Query().Get("hash") == corruptHash {
					_, _ = io.WriteString(w, "not-valid-bencode")
					return
				}
				_, _ = w.Write(staleTorrent)
			default:
				_, _ = io.WriteString(w, "{}")
			}
		}))
		t.Cleanup(malformedSrv.Close)

		stopHanging := make(chan struct{})
		hangingSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-r.Context().Done():
			case <-stopHanging:
			}
		}))
		t.Cleanup(func() {
			close(stopHanging)
			hangingSrv.CloseClientConnections()
			hangingSrv.Close()
		})

		healthyStub := qbtstub.New(t, dir)
		healthyStub.WebAPIVersion = "2.10.4"
		healthyStub.Seed(goodTorrent, dir)

		rig := newPermissionRig(t)
		selected := creatorAddInstance(t, rig, "selected", selectedStub.URL, true)
		creatorAddInstance(t, rig, "failing", failingStub.URL, true)
		creatorAddInstance(t, rig, "malformed", malformedSrv.URL, true)
		creatorAddInstance(t, rig, "hanging", hangingSrv.URL, true)
		creatorAddInstance(t, rig, "healthy", healthyStub.URL, true)
		browser := rig.sessionCookie(t)
		path := fmt.Sprintf("/api/instances/%d/torrent-creator", selected.ID)

		taskID := creatorSubmit(t, rig, path, browser, map[string]any{"sourcePath": source, "startSeeding": false})
		res := creatorFinished(t, rig, path, browser, taskID)
		require.True(t, res.Artifacts[0].Reused)
		_, info, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
		require.Equal(t, goodPieces, info.Pieces)
	})
}
