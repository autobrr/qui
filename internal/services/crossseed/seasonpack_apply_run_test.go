// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
)

type seasonPackApplyRig struct {
	fix      seasonPackTestFixture
	svc      *Service
	runs     *stubSeasonPackRunStore
	adds     *adderFake
	instance *models.Instance
}

func newSeasonPackApplyRig(t *testing.T) *seasonPackApplyRig {
	t.Helper()
	fix := newSeasonPackFixture(t)
	root := t.TempDir()
	inst := &models.Instance{
		ID: 1, Name: "Instance1", IsActive: true, HasLocalFilesystemAccess: true,
		UseHardlinks: true, HardlinkBaseDir: filepath.Join(root, "links"),
	}
	mediaDir := filepath.Join(root, "media")
	episodes := make([]qbt.Torrent, len(fix.packFiles))
	hashes := make([]string, len(fix.packFiles))
	for i, file := range fix.packFiles {
		hashes[i] = fmt.Sprintf("%040x", 0xa01+i)
		episodes[i] = qbt.Torrent{Hash: hashes[i], Name: strings.TrimSuffix(file, ".mkv"), ContentPath: filepath.Join(mediaDir, file), Progress: 1}
	}
	writeEpisodeSources(t, episodes)
	sm := newMultiFakeSyncManager(map[int][]qbt.Torrent{inst.ID: episodes}, map[int]*models.Instance{inst.ID: inst})
	sm.files = seasonPackEpisodeFiles(t, fix.torrentData, hashes...)
	instanceStore := &fakeInstanceStore{instances: map[int]*models.Instance{inst.ID: inst}}
	runs := &stubSeasonPackRunStore{}
	adds := &adderFake{serviceSync: &seasonPackSyncManager{fakeSyncManager: sm}}
	svc := testService(t, Parts{
		Settler:        NewSettler(&settleFake{}, runs),
		Settings:       defaultSettings(true, 0.75),
		Instances:      instanceStore,
		Sync:           adds,
		SeasonPackRuns: runs,
		BackendPool:    fsops.NewPool(instanceStore, local.NewBackend()),
	})
	return &seasonPackApplyRig{fix: fix, svc: svc, runs: runs, adds: adds, instance: inst}
}

func (r *seasonPackApplyRig) apply(t *testing.T) *seasonPackApplyResult {
	t.Helper()
	result, err := r.svc.applySeasonPack(t.Context(), seasonPackRequest{name: r.fix.packName, torrentData: r.fix.torrentData})
	require.NoError(t, err)
	return result
}

func TestASeasonPackApplyThatWaitsBehindAnAddedApplyOfThePackFindsItAdded(t *testing.T) {
	r := newSeasonPackApplyRig(t)
	torrentBytes, err := decodeTorrentData(r.fix.torrentData)
	require.NoError(t, err)
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	require.NoError(t, err)
	_, waiting := r.svc.seasonPackApplies.claim(collectHashes(meta)[0])
	defer waiting()

	require.True(t, r.apply(t).outcome.Applied())
	second := r.apply(t)

	require.Equal(t, packoutcome.AlreadyExists, second.outcome)
	require.Len(t, r.adds.added, 1, "the second apply adds nothing")
	require.Equal(t, "skipped", r.runs.runs[1].Status)
}

func TestARefusedSeasonPackAddSavesTheCoverageOfItsLinkedEpisodes(t *testing.T) {
	r := newSeasonPackApplyRig(t)
	r.adds.addErr = errors.New("add rejected")

	result := r.apply(t)

	require.Equal(t, packoutcome.AddRefused, result.outcome)
	require.Len(t, r.runs.runs, 1)
	run := r.runs.runs[0]
	require.Equal(t, "failed", run.Status)
	require.Equal(t, 4, run.MatchedEpisodes)
	require.Equal(t, 4, run.TotalEpisodes)
	require.InDelta(t, 1.0, run.Coverage, 1e-9)
}

func TestASeasonPackApplyThatNoInstanceTriesSavesARunWithNoInstance(t *testing.T) {
	r := newSeasonPackApplyRig(t)
	r.instance.UseHardlinks = false

	result := r.apply(t)

	require.Equal(t, packoutcome.NoEligibleInstance, result.outcome)
	require.Len(t, r.runs.runs, 1)
	require.Nil(t, r.runs.runs[0].InstanceID)
	require.Nil(t, r.runs.runs[0].AddedInstanceID)
}
