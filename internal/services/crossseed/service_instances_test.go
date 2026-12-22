// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/base64"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	internalqb "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
)

type orderedInstanceStore struct {
	ordered []*models.Instance
	byID    map[int]*models.Instance
	listErr error
}

func newOrderedInstanceStore(instances ...*models.Instance) *orderedInstanceStore {
	byID := make(map[int]*models.Instance, len(instances))
	for _, instance := range instances {
		byID[instance.ID] = instance
	}
	return &orderedInstanceStore{
		ordered: instances,
		byID:    byID,
	}
}

func (s *orderedInstanceStore) Get(_ context.Context, id int) (*models.Instance, error) {
	instance, ok := s.byID[id]
	if !ok {
		return nil, models.ErrInstanceNotFound
	}
	return instance, nil
}

func (s *orderedInstanceStore) List(_ context.Context) ([]*models.Instance, error) {
	if s.listErr != nil {
		return nil, s.listErr
	}
	instances := make([]*models.Instance, len(s.ordered))
	copy(instances, s.ordered)
	return instances, nil
}

func TestResolveInstances_SkipsDisabledInstances(t *testing.T) {
	t.Parallel()

	active := &models.Instance{ID: 1, Name: "active", IsActive: true}
	disabled := &models.Instance{ID: 2, Name: "disabled", IsActive: false}

	svc := testService(t, Parts{
		Instances: newOrderedInstanceStore(active, disabled),
	})

	tests := []struct {
		name      string
		requested []int
	}{
		{name: "global", requested: nil},
		{name: "targeted", requested: []int{active.ID, disabled.ID}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			instances, err := svc.resolveInstances(context.Background(), tt.requested)
			require.NoError(t, err)
			require.Len(t, instances, 1)
			require.Equal(t, active.ID, instances[0].ID)
		})
	}
}

type findCrossSeedsSyncManager struct {
	localMatchSyncManager
	sourceTorrent     qbt.Torrent
	cachedInstanceIDs []int
}

func (m *findCrossSeedsSyncManager) GetCachedInstanceTorrents(_ context.Context, instanceID int) ([]internalqb.CrossInstanceTorrentView, error) {
	m.cachedInstanceIDs = append(m.cachedInstanceIDs, instanceID)
	if instanceID == 1 {
		return []internalqb.CrossInstanceTorrentView{{TorrentView: &internalqb.TorrentView{Torrent: &m.sourceTorrent}, InstanceID: 1}}, nil
	}
	return nil, nil
}

func TestFindCrossSeeds_SkipsDisabledInstances(t *testing.T) {
	t.Parallel()

	active := &models.Instance{ID: 1, Name: "active", IsActive: true}
	disabled := &models.Instance{ID: 2, Name: "disabled", IsActive: false}
	source := qbt.Torrent{
		Hash:        "abc123def456abc123def456abc123def456abc1",
		Name:        "Movie.2025.1080p.BluRay.x264-GRP",
		SavePath:    "/downloads",
		ContentPath: "/downloads/Movie.2025.1080p.BluRay.x264-GRP.mkv",
	}

	syncManager := &findCrossSeedsSyncManager{
		sourceTorrent: source,
	}

	svc := testService(t, Parts{
		Instances: newOrderedInstanceStore(active, disabled),
		Sync:      syncManager,
	})

	resp, err := svc.FindCrossSeeds(context.Background(), active.ID, mustParseHash(t, source.Hash))
	require.NoError(t, err)
	require.NotNil(t, resp)
	require.Equal(t, []int{active.ID}, syncManager.cachedInstanceIDs)
}

type candidateReadSync struct {
	*fakeSyncManager
	disabled *models.Instance
	reads    []int
}

func (m *candidateReadSync) GetTorrentRefs(ctx context.Context, id int, filter internalqb.TorrentRefFilter) ([]*qbt.Torrent, error) {
	m.reads = append(m.reads, id)
	if id == m.disabled.ID && !m.disabled.IsActive {
		return nil, internalqb.ErrInstanceDisabled
	}
	return m.fakeSyncManager.GetTorrentRefs(ctx, id, filter)
}

func TestCrossSeedSkipsDisabledSources(t *testing.T) {
	const name = "Cedar.Harbor.2024.1080p.WEB-DL.x264-PINE.mkv"
	data := base64.StdEncoding.EncodeToString(createNamedFileTestTorrent(t, name, name, 1024))
	for _, tt := range []struct {
		name    string
		targets []int
		want    []int
	}{
		{name: "all", want: []int{1}},
		{name: "saved selection", targets: []int{2, 1, 1}, want: []int{1}},
		{name: "only disabled", targets: []int{2}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			active := &models.Instance{ID: 1, Name: "active", IsActive: true}
			disabled := &models.Instance{ID: 2, Name: "disabled"}
			sync := &candidateReadSync{fakeSyncManager: newFakeSyncManager(active, []qbt.Torrent{}, nil), disabled: disabled}
			svc := testService(t, Parts{Instances: newOrderedInstanceStore(active, disabled), Sync: sync})

			resp, err := svc.CrossSeed(t.Context(), &CrossSeedRequest{TorrentData: data, TargetInstanceIDs: tt.targets})
			require.NoError(t, err)
			require.Equal(t, tt.want, sync.reads)
			require.Len(t, resp.Results, len(tt.want))
			for i, id := range tt.want {
				require.Equal(t, id, resp.Results[i].InstanceID)
				require.Equal(t, runresult.NoMatch, resp.Results[i].Status)
			}
		})
	}
}

func TestRSSSkipsDisabledSources(t *testing.T) {
	const name = "Cedar.Harbor.2024.1080p.WEB-DL.x264-PINE"
	const hash = "0123456789abcdef0123456789abcdef01234567"
	active := &models.Instance{ID: 1, Name: "active", IsActive: true}
	reserve := &models.Instance{ID: 2, Name: "reserve", IsActive: true}
	torrents := []qbt.Torrent{{Name: name, Hash: hash, Progress: 1, TotalSize: 1024}}
	sync := &candidateReadSync{
		fakeSyncManager: newFakeSyncManager(active, torrents, map[string]qbt.TorrentFiles{hash: {{Name: name + ".mkv", Size: 1024}}}),
		disabled:        reserve,
	}
	sync.all[reserve.ID] = torrents
	svc := testService(t, Parts{Instances: newOrderedInstanceStore(active, reserve), Sync: sync})

	for _, tt := range []struct {
		name    string
		enabled bool
		targets []int
		want    []int
	}{
		{name: "before disabling", enabled: true, targets: []int{2}, want: []int{2}},
		{name: "only disabled", targets: []int{2}},
		{name: "mixed", targets: []int{2, 1}, want: []int{1}},
		{name: "all", want: []int{1}},
		{name: "enabled again", enabled: true, targets: []int{2}, want: []int{2}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			reserve.IsActive = tt.enabled
			sync.reads = nil
			snapshots := svc.buildAutomationSnapshots(t.Context(), tt.targets, nil)
			resp, err := svc.candidates.find(t.Context(), &FindCandidatesRequest{TorrentName: name, TargetInstanceIDs: tt.targets}, snapshots)
			require.NoError(t, err)
			require.Equal(t, tt.want, sync.reads)
			require.Len(t, resp.Candidates, len(tt.want))
			for i, id := range tt.want {
				require.Equal(t, id, resp.Candidates[i].InstanceID)
			}
		})
	}
}
