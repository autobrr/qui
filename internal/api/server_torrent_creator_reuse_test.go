// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/sshtest"
)

func TestTorrentCreatorReusesExistingTorrentsAndForceHashes(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("original"), 0o600))
	earlier := time.Now().Add(-time.Minute)
	require.NoError(t, os.Chtimes(source, earlier, earlier))
	client := qbtstub.New(t, dir)
	client.WebAPIVersion = "2.10.4"
	rig, path, browser := creatorTestRig(t, client.URL, true)
	taskID := creatorSubmit(t, rig, path, browser, map[string]any{
		"sourcePath": source, "startSeeding": false, "torrentFilePath": source + ".torrent",
		"trackers": []string{"https://old.example.invalid/private-old/announce"},
	})
	creatorFinished(t, rig, path, browser, taskID)
	_, original, originalBytes := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)

	request := map[string]any{
		"sourcePath": source, "startSeeding": false, "source": "BASE",
		"trackers": []string{"https://one.example.invalid/announce", "https://two.example.invalid/announce"},
	}
	taskID = creatorSubmit(t, rig, path, browser, request)
	result := creatorFinished(t, rig, path, browser, taskID)
	require.Len(t, result.Artifacts, 1)
	require.True(t, result.Artifacts[0].Reused)
	require.Empty(t, result.Warnings)
	require.Empty(t, client.LastParams("torrents/add"))
	mi, reused, raw := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	require.Equal(t, original.Pieces, reused.Pieces)
	require.Equal(t, "BASE", reused.Source)
	require.Len(t, mi.AnnounceList, 2)
	require.NotContains(t, raw, "private-old")

	require.NoError(t, os.WriteFile(source, []byte("modified"), 0o600))
	require.NoError(t, os.Chtimes(source, earlier, earlier))
	modified := metainfo.HashBytes([]byte("modified")).Bytes()
	taskID = creatorSubmit(t, rig, path, browser, request)
	require.True(t, creatorFinished(t, rig, path, browser, taskID).Artifacts[0].Reused)
	_, unseen, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	require.Equal(t, original.Pieces, unseen.Pieces)

	later := time.Now().Add(time.Hour)
	require.NoError(t, os.Chtimes(source, later, later))
	delete(request, "startSeeding")
	taskID = creatorSubmit(t, rig, path, browser, request)
	result = creatorFinished(t, rig, path, browser, taskID)
	require.False(t, result.Artifacts[0].Reused)
	mi, seeded, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	require.Equal(t, modified, seeded.Pieces)
	require.Equal(t, "true", client.LastParams("torrents/add").Get("skip_checking"))

	request["startSeeding"] = false
	request["forceNewHash"] = true
	request["torrentFilePath"] = source + ".torrent"
	taskID = creatorSubmit(t, rig, path, browser, request)
	result = creatorFinished(t, rig, path, browser, taskID)
	require.False(t, result.Artifacts[0].Reused)
	require.Equal(t, []qbittorrent.CreatorWarning{{Code: "saveFailed", Number: 1}}, result.Warnings)
	saved, err := os.ReadFile(source + ".torrent")
	require.NoError(t, err)
	require.Equal(t, []byte(originalBytes), saved)
	_, forced, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	require.Equal(t, modified, forced.Pieces)

	require.NoError(t, os.Chtimes(source, earlier, earlier))
	client.Edit(mi.HashInfoBytes().String(), func(torrent *qbtstub.Torrent) {
		torrent.CompletionOn = time.Now().Unix()
	})
	delete(request, "forceNewHash")
	delete(request, "torrentFilePath")
	taskID = creatorSubmit(t, rig, path, browser, request)
	result = creatorFinished(t, rig, path, browser, taskID)
	require.False(t, result.Artifacts[0].Reused)
	_, conflicted, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	require.Equal(t, modified, conflicted.Pieces)

	require.NoError(t, os.Remove(source+".torrent"))
	taskID = creatorSubmit(t, rig, path, browser, request)
	result = creatorFinished(t, rig, path, browser, taskID)
	require.True(t, result.Artifacts[0].Reused)
	_, exported, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	require.Equal(t, modified, exported.Pieces)

	require.NoError(t, os.Chtimes(source, later, later))
	result = creatorFinished(t, rig, path, browser, creatorSubmit(t, rig, path, browser, request))
	require.False(t, result.Artifacts[0].Reused, "the source changed after the torrent completed")

	t.Run("stale same-basename hardlink rehashes", func(t *testing.T) {
		linkedDir := filepath.Join(dir, "linked")
		require.NoError(t, os.Mkdir(linkedDir, 0o700))
		linked := filepath.Join(linkedDir, "feature.mkv")
		if err := os.Link(source, linked); err != nil {
			if errors.Is(err, errors.ErrUnsupported) || errors.Is(err, os.ErrPermission) {
				t.Skipf("hardlinks not supported: %v", err)
			}
			require.NoError(t, err)
		}
		require.NoError(t, os.WriteFile(linked, []byte("hardlink"), 0o600))
		require.NoError(t, os.Chtimes(linked, later, later))
		t.Cleanup(func() {
			request["sourcePath"] = source
			require.NoError(t, os.WriteFile(source, []byte("modified"), 0o600))
		})
		request["sourcePath"] = linked
		taskID = creatorSubmit(t, rig, path, browser, request)
		result = creatorFinished(t, rig, path, browser, taskID)
		require.False(t, result.Artifacts[0].Reused, "same-basename hardlink changed after completion")
		_, freshLinked, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
		require.Equal(t, metainfo.HashBytes([]byte("hardlink")).Bytes(), freshLinked.Pieces)
	})
	require.NoError(t, os.Chtimes(source, earlier, earlier))

	delete(request, "startSeeding")
	request["source"] = "SEEDED"
	taskID = creatorSubmit(t, rig, path, browser, request)
	result = creatorFinished(t, rig, path, browser, taskID)
	require.True(t, result.Artifacts[0].Reused)
	require.Empty(t, result.Warnings)
	mi, _, _ = creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	require.True(t, client.Has(mi.HashInfoBytes().String()))
	request["startSeeding"] = false

	request["trackers"] = []string{
		"https://one.example.invalid/" + strings.Repeat("a", 130<<10),
		"https://anthelion.me.example.invalid/announce",
	}
	taskID = creatorSubmit(t, rig, path, browser, request)
	result = creatorFinished(t, rig, path, browser, taskID)
	require.Len(t, result.Artifacts, 2)
	limited, _, raw := creatorDownload(t, rig, path+"/"+taskID+"/file?artifact=1", browser)
	require.Equal(t, "https://anthelion.me.example.invalid/announce", limited.Announce)
	require.LessOrEqual(t, len(raw), 250<<10)
}

func TestTorrentCreatorReusesAcrossPermittedLocalInstances(t *testing.T) {
	dir := t.TempDir()
	sourceDir := filepath.Join(dir, "source")
	peerDir := filepath.Join(dir, "peer-copy")
	require.NoError(t, os.MkdirAll(sourceDir, 0o700))
	require.NoError(t, os.MkdirAll(peerDir, 0o700))

	payload := []byte(strings.Repeat("feature\n", 50<<10))
	sourceFile := filepath.Join(sourceDir, "feature.mkv")
	require.NoError(t, os.WriteFile(sourceFile, payload, 0o600))

	folderSource := filepath.Join(sourceDir, "album-set")
	require.NoError(t, os.MkdirAll(folderSource, 0o700))
	partA := []byte(strings.Repeat("a", 20<<10))
	partB := []byte(strings.Repeat("b", 20<<10))
	require.NoError(t, os.WriteFile(filepath.Join(folderSource, "a.mkv"), partA, 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(folderSource, "b.mkv"), partB, 0o600))

	require.NoError(t, os.WriteFile(filepath.Join(peerDir, "feature.mkv"), payload, 0o600))
	peerFolder := filepath.Join(peerDir, "album-set")
	require.NoError(t, os.MkdirAll(peerFolder, 0o700))
	require.NoError(t, os.WriteFile(filepath.Join(peerFolder, "a.mkv"), partA, 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(peerFolder, "b.mkv"), partB, 0o600))

	selectedStub := qbtstub.New(t, sourceDir)
	selectedStub.WebAPIVersion = "2.10.4"
	peerStub := qbtstub.New(t, peerDir)
	peerStub.WebAPIVersion = "2.10.4"
	var peerSyncs atomic.Int32
	peerStub.OnSync = func() { peerSyncs.Add(1) }

	const pieceSize = 2 << 20
	filePieces := metainfo.HashBytes(payload).Bytes()
	peerStub.Seed(creatorBuildTorrent(t, metainfo.Info{
		Name: "feature.mkv", PieceLength: pieceSize, Length: int64(len(payload)), Pieces: filePieces,
	}), peerDir)
	folderBytes := append(slices.Clone(partA), partB...)
	folderPieces := append(metainfo.HashBytes(folderBytes[:32<<10]).Bytes(), metainfo.HashBytes(folderBytes[32<<10:]).Bytes()...)
	peerStub.Seed(creatorBuildTorrent(t, metainfo.Info{
		Name: "album-set", PieceLength: 32 << 10, Pieces: folderPieces,
		Files: []metainfo.FileInfo{{Path: []string{"a.mkv"}, Length: int64(len(partA))}, {Path: []string{"b.mkv"}, Length: int64(len(partB))}},
	}), peerDir)

	rig := newPermissionRig(t)
	selected := creatorAddInstance(t, rig, "selected-nonlocal", selectedStub.URL, false)
	creatorAddInstance(t, rig, "peer-local", peerStub.URL, true)
	browser := rig.sessionCookie(t)
	path := fmt.Sprintf("/api/instances/%d/torrent-creator", selected.ID)

	hosts := []string{"portugas.org", "hdbits.org", "onlyencodes.cc"}
	targets := make([]map[string]string, len(hosts))
	for i, host := range hosts {
		targets[i] = map[string]string{"announceURL": "https://" + host, "source": host}
	}
	taskID := creatorSubmit(t, rig, path, browser, map[string]any{
		"sourcePath": sourceFile, "sourceHost": "qui", "startSeeding": false, "trackerTargets": targets,
	})
	result := creatorFinished(t, rig, path, browser, taskID)
	require.Len(t, result.Artifacts, len(hosts))
	for i := range hosts {
		require.True(t, result.Artifacts[i].Reused)
		_, info, _ := creatorDownload(t, rig, fmt.Sprintf("%s/%s/file?artifact=%d", path, taskID, i), browser)
		require.EqualValues(t, pieceSize, info.PieceLength)
		require.Equal(t, filePieces, info.Pieces)
	}

	taskID = creatorSubmit(t, rig, path, browser, map[string]any{
		"sourcePath": sourceFile, "sourceHost": "qui", "startSeeding": false,
		"trackerTargets": targets, "maxPieceLength": 128 << 10,
	})
	result = creatorFinished(t, rig, path, browser, taskID)
	require.Len(t, result.Artifacts, len(hosts))
	for i := range hosts {
		require.False(t, result.Artifacts[i].Reused)
		_, info, _ := creatorDownload(t, rig, fmt.Sprintf("%s/%s/file?artifact=%d", path, taskID, i), browser)
		require.EqualValues(t, 64<<10, info.PieceLength)
	}

	taskID = creatorSubmit(t, rig, path, browser, map[string]any{
		"sourcePath": folderSource, "sourceHost": "qui", "startSeeding": false,
	})
	result = creatorFinished(t, rig, path, browser, taskID)
	require.Len(t, result.Artifacts, 1)
	require.True(t, result.Artifacts[0].Reused)
	_, folderInfo, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	require.Equal(t, folderPieces, folderInfo.Pieces)

	beforeForce := peerSyncs.Load()
	taskID = creatorSubmit(t, rig, path, browser, map[string]any{
		"sourcePath": folderSource, "sourceHost": "qui", "startSeeding": false, "forceNewHash": true,
	})
	result = creatorFinished(t, rig, path, browser, taskID)
	require.False(t, result.Artifacts[0].Reused)
	require.Equal(t, beforeForce, peerSyncs.Load(), "forceNewHash must not query peer instances")

	modifiedB := []byte(strings.Repeat("z", 20<<10))
	require.NoError(t, os.WriteFile(filepath.Join(folderSource, "b.mkv"), modifiedB, 0o600))
	taskID = creatorSubmit(t, rig, path, browser, map[string]any{
		"sourcePath": folderSource, "sourceHost": "qui", "startSeeding": false,
	})
	result = creatorFinished(t, rig, path, browser, taskID)
	require.True(t, result.Artifacts[0].Reused)
	_, folderInfo, _ = creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	require.Equal(t, folderPieces, folderInfo.Pieces)
	taskID = creatorSubmit(t, rig, path, browser, map[string]any{
		"sourcePath": folderSource, "sourceHost": "qui", "startSeeding": false, "forceNewHash": true,
	})
	result = creatorFinished(t, rig, path, browser, taskID)
	require.False(t, result.Artifacts[0].Reused)
	_, freshInfo, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", browser)
	expectedBytes := append(slices.Clone(partA), modifiedB...)
	expectedPieces := append(metainfo.HashBytes(expectedBytes[:freshInfo.PieceLength]).Bytes(), metainfo.HashBytes(expectedBytes[freshInfo.PieceLength:]).Bytes()...)
	require.Equal(t, expectedPieces, freshInfo.Pieces)
}

func TestTorrentCreatorSkipsIneligiblePeers(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	payload := []byte("eligible-check")
	require.NoError(t, os.WriteFile(source, payload, 0o600))
	seedBytes := creatorBuildTorrent(t, metainfo.Info{
		Name: "feature.mkv", PieceLength: 32 << 10, Length: int64(len(payload)), Pieces: metainfo.HashBytes(payload).Bytes(),
	})

	selectedStub := qbtstub.New(t, dir)
	selectedStub.WebAPIVersion = "2.10.4"
	inactiveStub := qbtstub.New(t, dir)
	nonlocalStub := qbtstub.New(t, dir)
	remoteStub := qbtstub.New(t, dir)
	var ineligibleSyncs atomic.Int32
	for _, stub := range []*qbtstub.Server{inactiveStub, nonlocalStub, remoteStub} {
		stub.WebAPIVersion = "2.10.4"
		stub.OnSync = func() { ineligibleSyncs.Add(1) }
		stub.Seed(seedBytes, dir)
	}

	rig := newPermissionRig(t)
	selected := creatorAddInstance(t, rig, "selected", selectedStub.URL, true)
	inactive := creatorAddInstance(t, rig, "inactive", inactiveStub.URL, true)
	_, err := rig.deps.InstanceStore.SetActiveState(t.Context(), inactive.ID, false)
	require.NoError(t, err)
	creatorAddInstance(t, rig, "nonlocal", nonlocalStub.URL, false)
	remote := creatorAddInstance(t, rig, "remote-ssh", remoteStub.URL, false)
	require.NoError(t, rig.deps.InstanceStore.SetSSHCredentials(t.Context(), remote.ID, "seedbox.example.invalid", 22, "qui", sshtest.PrivateKey("")))
	require.NoError(t, rig.deps.InstanceStore.SetHostKeyPin(t.Context(), remote.ID, "seedbox.example.invalid", 22, sshtest.HostKey()))

	browser := rig.sessionCookie(t)
	path := fmt.Sprintf("/api/instances/%d/torrent-creator", selected.ID)

	taskID := creatorSubmit(t, rig, path, browser, map[string]any{"sourcePath": source, "startSeeding": false})
	result := creatorFinished(t, rig, path, browser, taskID)
	require.False(t, result.Artifacts[0].Reused)
	require.Zero(t, ineligibleSyncs.Load(), "inactive, nonlocal, and remote-SSH peers must never be queried")
}
