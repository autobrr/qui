// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

func TestAnEpisodeLinkIsFoundAfterAnotherCandidateFailedItsCheck(t *testing.T) {
	dir := t.TempDir()
	packFile, episodeFile := filepath.Join(dir, "pack.mkv"), filepath.Join(dir, "episode.mkv")
	require.NoError(t, os.WriteFile(packFile, []byte("ep02"), 0o600))
	require.NoError(t, os.Link(packFile, episodeFile))
	inst := &models.Instance{ID: 1, Name: "home", IsActive: true, HasLocalFilesystemAccess: true}
	info, err := local.NewBackend().Lstat(context.Background(), packFile)
	require.NoError(t, err)
	key, ok := fsops.FileKeyOf(info.FileID, inst)
	require.True(t, ok)

	svc := hardlinkTestService(t, nil)
	pack := crossMatchTorrent(1, crossA, "Harbor.Watch.S01.1080p.WEB.h264-GRP", dir, dir, nil).view.Torrent
	episode := crossMatchTorrent(1, crossB, "Harbor.Watch.S01E02.1080p.WEB.h264-GRP.mkv", dir, episodeFile, nil)
	b := &batchFiles{svc: svc, instances: []*models.Instance{inst}, links: map[string]*localMatchContext{}, trustedIdentityOnly: true}
	matchCtx := b.linkContext(t.Context(), pack, 1)
	matchCtx.fetched, matchCtx.fileIDsFetched = true, true
	matchCtx.sourceFileIDs = map[fsops.FileKey]struct{}{key: {}}
	matchCtx.verificationErr = errors.New("candidate torrent cccc: permission denied")

	tier, err := b.episodeTier(t.Context(), pack, 1, func() (batchFileData, error) { return batchFileData{}, nil }, candidateEntry{instanceID: 1, hash: crossB, view: &episode.view})

	require.NoError(t, err)
	require.Equal(t, matchTypeHardlink, tier)
}

type fileReads struct {
	*tierSyncManager
	hashes map[string]int
}

func (m fileReads) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	for _, h := range hashes {
		m.hashes[h]++
	}
	return m.tierSyncManager.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
}

func TestTheDeleteCheckOfAPackReadsNoFileListForACopiedEpisode(t *testing.T) {
	svc, reads := episodeOfPackFixture(t, false)

	matches, err := findDeleteMatches(t, svc, crossA)

	require.NoError(t, err)
	require.Empty(t, matches)
	require.Empty(t, reads.hashes, "a copy of the episode has one link, so qui reads no file list")
}

func episodeOfPackFixture(t *testing.T, link bool) (*Service, fileReads) {
	t.Helper()
	reads := singleFileOfPackFixture(t, link, packEpisodeName)
	return testService(t, localMatchParts(reads)), reads
}

const packEpisodeName = "Harbor.Watch.S01E02.1080p.WEB.h264-GRP"

func singleFileOfPackFixture(t *testing.T, link bool, episode string) fileReads {
	t.Helper()
	const pack = "Harbor.Watch.S01.1080p.WEB.h264-GRP"
	dir := t.TempDir()
	packFile, single := filepath.Join(dir, pack, episode+".mkv"), filepath.Join(dir, "single", episode+".mkv")
	require.NoError(t, os.MkdirAll(filepath.Dir(packFile), 0o755))
	require.NoError(t, os.MkdirAll(filepath.Dir(single), 0o755))
	require.NoError(t, os.WriteFile(packFile, []byte("ep02"), 0o600))
	if link {
		require.NoError(t, os.Link(packFile, single))
	} else {
		require.NoError(t, os.WriteFile(single, []byte("ep02"), 0o600))
	}
	sm := deleteMatchLibrary(
		withTotalSize(crossMatchTorrent(1, crossA, pack, dir, filepath.Join(dir, pack), qbt.TorrentFiles{{Name: pack + "/" + episode + ".mkv", Size: 4}})),
		withTotalSize(crossMatchTorrent(1, crossB, episode+".mkv", filepath.Dir(single), single, qbt.TorrentFiles{{Name: episode + ".mkv", Size: 4}})))
	return fileReads{tierSyncManager: sm, hashes: map[string]int{}}
}

func TestAnAutomationSeesTheHardlinkedEpisodeOfAPack(t *testing.T) {
	svc, _ := episodeOfPackFixture(t, true)

	result := svc.BuildCrossMatchSets(t.Context(), 1, CrossMatchNeeds{SameExists: true})

	require.Contains(t, result.SameInstanceExists, crossA)
	require.Empty(t, result.SameInstanceUnknown)
}

func TestAnAutomationReadsNoFileListForACopiedEpisodeOfAPack(t *testing.T) {
	svc, reads := episodeOfPackFixture(t, false)

	result := svc.BuildCrossMatchSets(t.Context(), 1, CrossMatchNeeds{SameExists: true})

	require.Empty(t, result.SameInstanceExists)
	require.Empty(t, result.SameInstanceUnknown)
	require.Empty(t, reads.hashes)
}

func TestAnEpisodeIsInThePackFolderWhateverTheCaseAndSeparators(t *testing.T) {
	for _, row := range []struct {
		episode, pack string
		in            bool
	}{
		{`D:\TV\Harbor.Watch.S01\Harbor.Watch.S01E02.mkv`, `d:/tv/harbor.watch.s01`, true},
		{"/data/Harbor.Watch.S01/e02.mkv", "/data/Harbor.Watch.S01", true},
		{"/data/Harbor.Watch.S01.REPACK/e02.mkv", "/data/Harbor.Watch.S01", false},
		{"/data/other/e02.mkv", "/data/Harbor.Watch.S01", false},
	} {
		require.Equal(t, row.in, inFolder(row.episode, row.pack), row.episode)
	}
}

func TestAnAutomationTrustsNoRemoteIdentityForTheEpisodeOfAPack(t *testing.T) {
	reads := singleFileOfPackFixture(t, true, packEpisodeName)
	remoteExec := &models.Instance{ID: 1, Name: "box", IsActive: true, SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key", SSHHostKeyEncrypted: "enc-hostkey", SSHTier: models.SSHTierExec}
	instances := newOrderedInstanceStore(remoteExec)
	svc := testService(t, Parts{
		Instances:   instances,
		Sync:        reads,
		BackendPool: fsops.NewPoolWithRemote(instances, local.NewBackend(), func(*models.Instance) fsops.Backend { return local.NewBackend() }),
	})

	result := svc.BuildCrossMatchSets(t.Context(), 1, CrossMatchNeeds{SameExists: true})

	require.NotContains(t, result.SameInstanceExists, crossA, "only trusted identity counts for a link (ADR 0032)")
}

func TestAnAutomationChecksTheLinksOfSingleEpisodeFilesOnly(t *testing.T) {
	reads := singleFileOfPackFixture(t, true, "Harbor.Watch.S01.Extras.1080p.WEB.h264-OTHER")
	svc := testService(t, localMatchParts(reads))

	result := svc.BuildCrossMatchSets(t.Context(), 1, CrossMatchNeeds{SameExists: true})

	require.NotContains(t, result.SameInstanceExists, crossA)
}
