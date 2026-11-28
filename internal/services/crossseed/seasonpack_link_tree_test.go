// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"bytes"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/linktree"
	"github.com/autobrr/qui/pkg/pathutil"
)

func TestApplySeasonPack_TakenFolderNameGivesTheHashedFolder(t *testing.T) {
	fix := newSeasonPackFixture(t)
	baseDir := t.TempDir()
	sourceDir := t.TempDir()
	inst := &models.Instance{
		ID: 1, Name: "Test", IsActive: true, HasLocalFilesystemAccess: true, UseHardlinks: true,
		HardlinkBaseDir: baseDir, HardlinkDirPreset: "flat",
	}

	hashes := []string{"e01", "e02", "e03", "e04"}
	torrents := make([]qbt.Torrent, 0, len(fix.packFiles))
	for i, fileName := range fix.packFiles {
		torrents = append(torrents, qbt.Torrent{
			Hash: hashes[i], Name: strings.TrimSuffix(fileName, filepath.Ext(fileName)),
			ContentPath: filepath.Join(sourceDir, fileName), Progress: 1.0,
		})
	}
	writeEpisodeSources(t, torrents)

	takenFolder := filepath.Join(baseDir, fix.packName)
	otherFile := filepath.Join(takenFolder, fix.packFiles[0])
	require.NoError(t, os.MkdirAll(takenFolder, 0o755))
	require.NoError(t, os.WriteFile(otherFile, []byte("another torrent"), 0o600))

	torrentBytes, err := base64.StdEncoding.DecodeString(fix.torrentData)
	require.NoError(t, err)
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	require.NoError(t, err)
	hashedFolder := filepath.Join(baseDir, pathutil.HashedIsolationFolder(meta.HashV1.String(), fix.packName))

	apply := func() *adderFake {
		t.Helper()
		baseSM := newMultiFakeSyncManager(map[int][]qbt.Torrent{inst.ID: torrents}, map[int]*models.Instance{inst.ID: inst})
		baseSM.files = seasonPackEpisodeFiles(t, fix.torrentData, hashes...)
		svc := &Service{
			instanceStore:            &fakeInstanceStore{instances: map[int]*models.Instance{inst.ID: inst}},
			syncManager:              &seasonPackSyncManager{fakeSyncManager: baseSM},
			releaseCache:             NewReleaseCache(),
			automationSettingsLoader: defaultSettings(true, 1.0),
			seasonPackRunStore:       &stubSeasonPackRunStore{},
		}
		svc.SetBackendPool(fsops.NewPool(svc.instanceStore, local.NewBackend()))
		adds := withLinkAdder(svc)
		result, err := svc.applySeasonPack(t.Context(), seasonPackRequest{
			name: fix.packName, torrentData: fix.torrentData, instanceIDs: []int{inst.ID},
		})
		require.NoError(t, err)
		require.True(t, result.applied, "%+v", result)
		require.Len(t, adds.added, 1)
		return adds
	}
	requireTree := func() {
		t.Helper()
		require.ElementsMatch(t, fix.packFiles, linkedPackFiles(t, filepath.Join(hashedFolder, fix.packName), torrentContentPaths(torrents)...))
		for _, name := range fix.packFiles {
			info, err := local.NewBackend().Lstat(t.Context(), filepath.Join(hashedFolder, fix.packName, name))
			require.NoError(t, err)
			require.Equal(t, uint64(2), info.Nlinks, "%s has one link besides its source", name)
		}
		entries, err := os.ReadDir(takenFolder)
		require.NoError(t, err)
		require.Len(t, entries, 1, "the existing folder does not change")
		data, err := os.ReadFile(otherFile)
		require.NoError(t, err)
		require.Equal(t, "another torrent", string(data))
	}

	first := apply()
	require.Equal(t, hashedFolder, first.added[0]["savepath"])
	requireTree()

	second := apply()
	require.Equal(t, hashedFolder, second.added[0]["savepath"], "the same pack again reuses its hashed folder")
	requireTree()
}

func TestSeasonPackAddFailureLogsOnlyAFailedRollback(t *testing.T) {
	tests := []struct {
		name          string
		removeTreeErr error
		wantWarning   bool
	}{
		{name: "the rollback removes the tree"},
		{name: "the rollback fails", removeTreeErr: errors.New("device busy"), wantWarning: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fix := newSeasonPackFixture(t)
			root := t.TempDir()
			baseDir, sourceDir := filepath.Join(root, "links"), filepath.Join(root, "media")
			inst := &models.Instance{
				ID: 1, Name: "Test", IsActive: true, HasLocalFilesystemAccess: true, UseHardlinks: true,
				HardlinkBaseDir: baseDir, HardlinkDirPreset: "flat",
			}
			hashes := []string{"e01", "e02", "e03", "e04"}
			torrents := make([]qbt.Torrent, 0, len(fix.packFiles))
			for i, fileName := range fix.packFiles {
				torrents = append(torrents, qbt.Torrent{
					Hash: hashes[i], Name: strings.TrimSuffix(fileName, filepath.Ext(fileName)),
					ContentPath: filepath.Join(sourceDir, fileName), Progress: 1.0,
				})
			}
			writeEpisodeSources(t, torrents)

			baseSM := newMultiFakeSyncManager(map[int][]qbt.Torrent{inst.ID: torrents}, map[int]*models.Instance{inst.ID: inst})
			baseSM.files = seasonPackEpisodeFiles(t, fix.torrentData, hashes...)
			svc := &Service{
				instanceStore:            &fakeInstanceStore{instances: map[int]*models.Instance{inst.ID: inst}},
				syncManager:              &seasonPackSyncManager{fakeSyncManager: baseSM},
				releaseCache:             NewReleaseCache(),
				automationSettingsLoader: defaultSettings(true, 1.0),
				seasonPackRunStore:       &stubSeasonPackRunStore{},
			}
			svc.SetBackendPool(fsops.NewPool(svc.instanceStore, &faultyLinkBackend{Backend: local.NewBackend(), removeTreeErr: tt.removeTreeErr}))
			withLinkAdder(svc).addErr = errors.New("add rejected")
			previousLogger := log.Logger
			var logs bytes.Buffer
			log.Logger = zerolog.New(&logs).Level(zerolog.WarnLevel)
			t.Cleanup(func() { log.Logger = previousLogger })

			result, err := svc.applySeasonPack(t.Context(), seasonPackRequest{
				name: fix.packName, torrentData: fix.torrentData, instanceIDs: []int{inst.ID},
			})

			require.NoError(t, err)
			require.False(t, result.applied, "%+v", result)
			warned := strings.Contains(logs.String(), "season pack: failed to rollback after add failure")
			require.Equal(t, tt.wantWarning, warned, logs.String())
			if tt.wantWarning {
				require.Contains(t, logs.String(), "device busy")
			}
		})
	}
}

func TestSeasonPackPlanErrorNamesTheMissingBaseDirOnlyForAWalkFailure(t *testing.T) {
	cause := errors.New("mkdir /links: not a directory")
	noBaseDir := "layout_mismatch: no base directory on same filesystem as season pack sources (last error: mkdir /links: not a directory)"
	tests := []struct {
		kind linktree.FailureKind
		want string
	}{
		{kind: linktree.NoBaseDir, want: noBaseDir},
		{kind: linktree.ConnectionLost, want: noBaseDir},
		{kind: linktree.InvalidPlan, want: "layout_mismatch: mkdir /links: not a directory"},
	}
	for _, tt := range tests {
		err := seasonPackPlanError(&linktree.Error{Kind: tt.kind, Err: cause})
		require.ErrorIs(t, err, errLayoutMismatch)
		require.EqualError(t, err, tt.want, "kind %d", tt.kind)
	}
}

func TestBuildSeasonPackPlanRefusesAPackPathThatLeavesThePackFolder(t *testing.T) {
	for _, name := range []string{
		"Show.S01.1080p.WEB.x264-GRP/../Show.S01E01.1080p.WEB.x264-GRP.mkv",
		"Show.S01.1080p.WEB.x264-GRP/../Other.S01.1080p.WEB.x264-GRP/Show.S01E01.1080p.WEB.x264-GRP.mkv",
		"Show.S01.1080p.WEB.x264-GRP/../../Show.S01E01.1080p.WEB.x264-GRP.mkv",
	} {
		local := map[episodeIdentity]seasonPackLocalFile{
			{series: 1, episode: 1}: {sourcePath: "/media/Show.S01E01.1080p.WEB.x264-GRP.mkv", size: 10, packFile: name},
		}
		_, err := matcher{}.buildSeasonPackPlan(fsops.SlashPaths, qbt.TorrentFiles{{Name: name, Size: 10}}, local)
		require.ErrorIs(t, err, errLayoutMismatch, name)
		require.ErrorContains(t, err, "layout_mismatch: invalid pack target path \""+name+"\": ", name)
	}
}
