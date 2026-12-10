// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/base64"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/scheduleddelete"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type scheduledDeleteRig struct {
	module    *scheduleddelete.Module
	instances []*models.Instance
}

func newScheduledDeleteRig(t *testing.T, instanceCount int) scheduledDeleteRig {
	t.Helper()
	db := testdb.NewMigratedSQLite(t, "crossseed-scheduled-delete")
	store, err := models.NewInstanceStore(db, make([]byte, 32))
	require.NoError(t, err)
	rig := scheduledDeleteRig{}
	for range instanceCount {
		instance, err := store.Create(t.Context(), "stub", "http://127.0.0.1:1", "", "", nil, nil, false, nil)
		require.NoError(t, err)
		instance.IsActive = true
		rig.instances = append(rig.instances, instance)
	}
	rig.module, err = scheduleddelete.New(t.Context(), db, models.NewCrossSeedBlocklistStore(db))
	require.NoError(t, err)
	return rig
}

func (r scheduledDeleteRig) schedule(t *testing.T, instanceID int, torrent qbt.Torrent) {
	t.Helper()
	terms, err := scheduleddelete.NewTerms(new(int64(7*24*3600)), nil, false, false)
	require.NoError(t, err)
	require.NoError(t, r.module.Schedule(t.Context(), instanceID, []scheduleddelete.Torrent{{Hash: torrent.Hash, AddedOn: torrent.AddedOn}}, terms))
}

func (r scheduledDeleteRig) cancel(t *testing.T, instanceID int, torrent qbt.Torrent) {
	t.Helper()
	require.NoError(t, r.module.Cancel(t.Context(), instanceID, []string{torrent.Hash}))
}

func TestSourceGateRefusesATorrentWithAScheduledDelete(t *testing.T) {
	t.Parallel()

	rig := newScheduledDeleteRig(t, 2)
	scheduledOn, other := rig.instances[0].ID, rig.instances[1].ID
	torrent := qbt.Torrent{Hash: "5ced00000000000000000000000000000000a001", Name: "Quiet.Harbor.2025.1080p.WEB-DL.H.264-LUMA", Progress: 1, State: qbt.TorrentStateUploading, AddedOn: 100}

	featureOff := testService(t, Parts{})
	featureOn := testService(t, Parts{})
	featureOn.SetScheduledDeletes(rig.module)

	assert.Equal(t, sourcePass, featureOn.sourceGate().check(scheduledOn, &torrent, sourceFilter{}), "no schedule yet")

	rig.schedule(t, scheduledOn, torrent)
	answer := featureOn.sourceGate().check(scheduledOn, &torrent, sourceFilter{})
	assert.Equal(t, sourceScheduledDelete, answer)
	assert.True(t, answer.lasting(), "a Scheduled delete is a lasting refusal")
	assert.Equal(t, sourcePass, featureOn.sourceGate().check(other, &torrent, sourceFilter{}), "the same hash on another instance")
	assert.Equal(t, sourcePass, featureOff.sourceGate().check(scheduledOn, &torrent, sourceFilter{}), "Experimental feature off")
	addedAgain := torrent
	addedAgain.AddedOn = 200
	assert.Equal(t, sourcePass, featureOn.sourceGate().check(scheduledOn, &addedAgain, sourceFilter{}), "the torrent was added again with the same hash")

	rig.cancel(t, scheduledOn, torrent)
	assert.Equal(t, sourcePass, featureOn.sourceGate().check(scheduledOn, &torrent, sourceFilter{}), "right after a cancel")
}

func TestWebhookCheckFindsNoMatchInATorrentWithAScheduledDelete(t *testing.T) {
	t.Parallel()

	rig := newScheduledDeleteRig(t, 1)
	instance := rig.instances[0]
	torrent := qbt.Torrent{
		Hash: "5ced00000000000000000000000000000000a002", Name: "Starbound.Route.2025.1080p.WEB-DL.H.264-LUMA",
		Size: 1_000_000, TotalSize: 1_000_000, Progress: 1, State: qbt.TorrentStateUploading, AddedOn: 100,
	}
	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instance.ID: instance}},
		Sync:      newFakeSyncManager(instance, []qbt.Torrent{torrent}, nil),
	})
	svc.settingsSource = fixedSettings{settings: &models.CrossSeedAutomationSettings{}}
	svc.SetScheduledDeletes(rig.module)
	check := func() *WebhookCheckResponse {
		t.Helper()
		resp, err := checkOnHeld(t, svc, &WebhookCheckRequest{InstanceIDs: []int{instance.ID}, TorrentName: torrent.Name, Size: uint64(torrent.Size)})
		require.NoError(t, err)
		return resp
	}

	require.True(t, check().CanCrossSeed, "with no schedule the torrent matches")
	rig.schedule(t, instance.ID, torrent)
	blocked := check()
	require.False(t, blocked.CanCrossSeed, "the only match has a Scheduled delete")
	require.Equal(t, "skip", blocked.Recommendation, "qui holds no match, not one that is pending")
	require.Empty(t, blocked.Matches)
	rig.cancel(t, instance.ID, torrent)
	require.True(t, check().CanCrossSeed, "a cancel ends the block at once")
}

type schedulesWhileAddWaits struct {
	*recordingApplySyncManager
	whileWaiting func()
}

func (s *schedulesWhileAddWaits) GetTorrentProperties(ctx context.Context, instanceID int, hash string) (*qbt.TorrentProperties, error) {
	s.whileWaiting()
	return s.recordingApplySyncManager.GetTorrentProperties(ctx, instanceID, hash)
}

func TestManualMatchRefusesATargetWithAScheduledDelete(t *testing.T) {
	t.Parallel()

	const (
		name = "Quiet.Harbor.2025.1080p.WEB-DL.H.264-LUMA"
		size = int64(4 << 20)
	)
	target := qbt.Torrent{
		Hash: "5ced00000000000000000000000000000000a003", Name: name, Size: size, Progress: 1, State: qbt.TorrentStateUploading, AddedOn: 100,
		SavePath: "/data/movies", ContentPath: "/data/movies/" + name + ".mkv",
	}
	tests := []struct {
		name            string
		scheduledBefore bool
	}{
		{name: "scheduled before the match", scheduledBefore: true},
		{name: "scheduled while the add waits on qBittorrent"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			rig := newScheduledDeleteRig(t, 1)
			instance := rig.instances[0]
			recording := &recordingApplySyncManager{applyFakeSyncManager: &applyFakeSyncManager{newFakeSyncManager(instance, []qbt.Torrent{target}, map[string]qbt.TorrentFiles{target.Hash: {{Name: name + ".mkv", Size: size}}})}}
			sync := &schedulesWhileAddWaits{recordingApplySyncManager: recording, whileWaiting: func() {}}
			svc := manualMatchServiceOn(t, instance, sync)
			svc.SetScheduledDeletes(rig.module)
			if tt.scheduledBefore {
				rig.schedule(t, instance.ID, target)
			} else {
				sync.whileWaiting = func() { rig.schedule(t, instance.ID, target) }
			}

			resp, err := svc.CrossSeed(t.Context(), &CrossSeedRequest{
				TorrentData:       base64.StdEncoding.EncodeToString(createNamedFileTestTorrent(t, name, name+".mkv", size)),
				TargetInstanceIDs: []int{instance.ID},
				ManualTargetHash:  target.Hash,
			})
			if tt.scheduledBefore {
				require.EqualError(t, err, ErrSourceScheduledDelete.Error())
			} else {
				require.NoError(t, err)
				require.Len(t, resp.Results, 1)
				require.Equal(t, runresult.SourceRefused, resp.Results[0].Status)
				require.Equal(t, ErrSourceScheduledDelete.Error(), resp.Results[0].Message)
			}
			require.Empty(t, recording.addOptions)
		})
	}
}
