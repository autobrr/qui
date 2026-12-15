// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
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

func TestTorrentCreatorKeepsDownloadsAcrossEndpointChangesAndDisablement(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("source contents"), 0o600))
	original := qbtstub.New(t, dir)
	replacement := qbtstub.New(t, dir)
	rig := newPermissionRig(t)
	instance := creatorAddInstance(t, rig, "selected", original.URL, false)
	path := fmt.Sprintf("/api/instances/%d/torrent-creator", instance.ID)
	key := rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite}, models.Permission{Area: models.AreaInstances, Level: models.LevelWrite})

	started, release := make(chan struct{}), make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	t.Cleanup(unblock)
	gate := sync.OnceFunc(func() {
		close(started)
		<-release
	})
	original.SetOnAdd(func(string) { gate() })
	first := creatorSubmit(t, rig, path, key, map[string]any{"sourcePath": source, "sourceHost": "qui"})
	select {
	case <-started:
	case <-time.After(10 * time.Second):
		t.Fatal("first job did not reach the add gate")
	}

	const announce = "https://tracker.example.invalid/test-credential/announce"
	second := creatorSubmit(t, rig, path, key, map[string]any{
		"sourcePath": source, "sourceHost": "qui", "trackers": []string{announce},
	})
	require.Equal(t, "Queued", creatorStatus(t, rig, path, key, second).Status)
	_, err := rig.deps.InstanceStore.Update(t.Context(), instance.ID, instance.Name, replacement.URL, "user", "pass", nil, nil, nil)
	require.NoError(t, err)
	rig.deps.ClientPool.RemoveClient(instance.ID)
	unblock()

	require.Empty(t, creatorFinished(t, rig, path, key, first).Warnings)
	result := creatorFinished(t, rig, path, key, second)
	require.Equal(t, []qbittorrent.CreatorWarning{{Code: "endpointChanged"}}, result.Warnings)
	require.Empty(t, replacement.LastParams("torrents/add"))
	mi, _, _ := creatorDownload(t, rig, path+"/"+second+"/file", key)
	require.Equal(t, announce, mi.Announce)

	statusPath := fmt.Sprintf("/api/instances/%d/status", instance.ID)
	status, body := rig.sendBody(t, http.MethodPut, statusPath, key, nil, `{"isActive":false}`)
	require.Equal(t, http.StatusOK, status, body)
	_, err = rig.deps.SyncManager.GetTorrentCreationFile(t.Context(), instance.ID, second, 0)
	require.ErrorIs(t, err, qbittorrent.ErrInstanceDisabled)
	status, body = rig.sendBody(t, http.MethodPut, statusPath, key, nil, `{"isActive":true}`)
	require.Equal(t, http.StatusOK, status, body)
	mi, _, _ = creatorDownload(t, rig, path+"/"+second+"/file", key)
	require.Equal(t, announce, mi.Announce)
}

func TestTorrentCreatorKeepsRenamedSingleFileTorrentForDownload(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("source contents"), 0o600))
	client := qbtstub.New(t, dir)
	rig, path, key := creatorTestRig(t, client.URL, false)
	id := creatorSubmit(t, rig, path, key, map[string]any{
		"sourcePath": source, "sourceHost": "qui", "name": "renamed.mkv",
	})
	require.Equal(t, []qbittorrent.CreatorWarning{{Code: "renamedFile"}}, creatorFinished(t, rig, path, key, id).Warnings)
	require.Empty(t, client.LastParams("torrents/add"))
	_, info, _ := creatorDownload(t, rig, path+"/"+id+"/file", key)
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

	perms := []models.Permission{{Area: models.AreaTorrents, Level: models.LevelWrite}}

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
		unrestricted := rig.key(t, perms...)
		restricted := newUsedAPIKey(t, rig.authDB, "restricted", perms, []int{selected.ID})
		firstKey, secondKey := restricted, restricted
		if firstUnrestricted {
			firstKey = unrestricted
		}
		if secondUnrestricted {
			secondKey = unrestricted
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

		firstID := creatorSubmit(t, rig, path, firstKey, map[string]any{
			"sourcePath": source, "sourceHost": "qui", "entropy": true,
		})
		select {
		case <-started:
		case <-time.After(10 * time.Second):
			unblock()
			t.Fatalf("first job did not reach add gate: %+v", creatorStatus(t, rig, path, firstKey, firstID))
		}
		secondID := creatorSubmit(t, rig, path, secondKey, map[string]any{
			"sourcePath": source, "sourceHost": "qui", "startSeeding": false,
		})
		require.Equal(t, "Queued", creatorStatus(t, rig, path, secondKey, secondID).Status)
		require.Equal(t, "finishing", creatorStatus(t, rig, path, firstKey, firstID).Phase)
		unblock()

		firstRes := creatorFinished(t, rig, path, firstKey, firstID)
		secondRes := creatorFinished(t, rig, path, secondKey, secondID)
		require.Empty(t, firstRes.Phase)
		require.Equal(t, firstUnrestricted, firstRes.Artifacts[0].Reused)
		require.Equal(t, secondUnrestricted, secondRes.Artifacts[0].Reused)
		_, firstInfo, _ := creatorDownload(t, rig, path+"/"+firstID+"/file", firstKey)
		_, secondInfo, _ := creatorDownload(t, rig, path+"/"+secondID+"/file", secondKey)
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
		restricted3 := newUsedAPIKey(t, rig3.authDB, "restricted", perms, []int{sel3.ID})
		unrestricted3 := rig3.key(t, perms...)

		restrictedID := creatorSubmit(t, rig3, path3, restricted3, map[string]any{"sourcePath": source, "startSeeding": false})
		require.True(t, creatorFinished(t, rig3, path3, restricted3, restrictedID).Artifacts[0].Reused)
		require.Zero(t, conflictSyncs.Load(), "inaccessible peer must not be queried")

		unrestrictedID := creatorSubmit(t, rig3, path3, unrestricted3, map[string]any{"sourcePath": source, "startSeeding": false})
		require.False(t, creatorFinished(t, rig3, path3, unrestricted3, unrestrictedID).Artifacts[0].Reused)
		_, info, _ := creatorDownload(t, rig3, path3+"/"+unrestrictedID+"/file", unrestricted3)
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
		key := rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})

		for _, id := range []int{instA.ID, instB.ID} {
			path := fmt.Sprintf("/api/instances/%d/torrent-creator", id)
			taskID := creatorSubmit(t, rig, path, key, map[string]any{"sourcePath": source, "startSeeding": false})
			res := creatorFinished(t, rig, path, key, taskID)
			require.False(t, res.Artifacts[0].Reused)
			_, info, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", key)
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
		key := rig.key(t, models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite})
		path := fmt.Sprintf("/api/instances/%d/torrent-creator", selected.ID)

		taskID := creatorSubmit(t, rig, path, key, map[string]any{"sourcePath": source, "startSeeding": false})
		res := creatorFinished(t, rig, path, key, taskID)
		require.True(t, res.Artifacts[0].Reused)
		_, info, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", key)
		require.Equal(t, goodPieces, info.Pieces)
	})
}
