// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/pkg/infohash"
)

type slowResume struct{ lookupFake }

func (s *slowResume) BulkAction(ctx context.Context, instanceID int, hashes []string, action string) error {
	if err := s.lookupFake.BulkAction(ctx, instanceID, hashes, action); err != nil {
		return err
	}
	<-ctx.Done()
	return ctx.Err()
}

func TestLibraryRecheckAfterSlowResumeInSamePoll(t *testing.T) {
	check := new(runhistory.Recheck)
	synctest.Test(t, func(t *testing.T) {
		const track = "Daybreak/01 - Tide.flac"
		sync := &slowResume{}
		sync.listed = []qbt.Torrent{
			*scripted(v1hash, qbt.TorrentStateStoppedUp, 1, 0),
			*torrentAt(qbt.TorrentStateStoppedDl, .5, 16384),
		}
		sync.files = map[string]qbt.TorrentFiles{hash1: {{Name: track, Size: 32768, Progress: .5, PieceRange: []int{0, 1}}}}
		sync.pieces = map[string][]qbt.PieceState{hash1: {qbt.PieceStateNotDownloadYet, qbt.PieceStateAlreadyDownloaded}}
		hashes := []infohash.Hash{mustParseHash(t, v1hash), mustParseHash(t, hash1)}
		pending := map[string]*pendingResume{
			recheckResumeKey(1, hashes[0]): {instanceID: 1, hash: hashes[0], budgetBytes: new(int64), sawChecking: true},
			recheckResumeKey(1, hashes[1]): {instanceID: 1, hash: hashes[1], budgetBytes: new(int64), sawChecking: true, recheck: check, linkedPaths: map[string]struct{}{track: {}}},
		}
		NewSettler(sync, nil).pollInstance(t.Context(), pending, 1, hashes)
		require.Equal(t, []string{"resume:" + v1hash}, sync.actions)
	})

	r := newLibraryRunListRig(t)
	id := r.finishedRun(t, time.Now(), 1)
	history := r.svc.libraryRunHistory(&models.CrossSeedSearchRun{ID: id})
	history.Add(t.Context(), runhistory.Result{Reason: runresult.AddedHardlink, Recheck: check})
	history.Close(t.Context())
	page, err := r.svc.SearchRunResults(t.Context(), id, runhistory.Query{})
	require.NoError(t, err)
	require.Len(t, page.Results, 1)
	require.Equal(t, runhistory.ContentMismatch, page.Results[0].Recheck)
}

func TestLibraryRecheckAtZeroProgressRequiresAnObservedCheck(t *testing.T) {
	r := newLibraryRunListRig(t)
	id := r.finishedRun(t, time.Now(), 1)
	const track = "Daybreak/01 - Tide.flac"
	stopped := torrentAt(qbt.TorrentStateStoppedDl, 0, 16384)
	sync := &settleFake{
		polls:  polls(stopped, torrentAt(qbt.TorrentStateCheckingDl, 0, 16384), torrentAt(qbt.TorrentStateStoppedDl, 0, 0), stopped, stopped),
		files:  map[string]qbt.TorrentFiles{hash1: {{Name: track, Size: 16384, PieceRange: []int{0, 0}}}},
		pieces: map[string][]qbt.PieceState{hash1: {qbt.PieceStateNotDownloadYet}},
	}
	settler := NewSettler(sync, nil)
	hashes := []infohash.Hash{mustParseHash(t, hash1)}
	outcome := settler.Settle(withRecheckReporting(t.Context()), AddedTorrent{
		InstanceID: r.instanceID, Hashes: hashes, Gate: GateThreshold, Threshold: .95, LinkedPaths: map[string]struct{}{track: {}},
	})
	history := r.svc.libraryRunHistory(&models.CrossSeedSearchRun{ID: id})
	history.Add(t.Context(), runhistory.Result{Reason: runresult.AddedHardlink, Recheck: outcome.recheck})
	history.Close(t.Context())
	require.Len(t, settler.queue, 1)
	req := <-settler.queue
	pending := map[string]*pendingResume{recheckResumeKey(req.instanceID, req.hash): req}
	for i, want := range []runhistory.RecheckStatus{runhistory.Rechecking, runhistory.Rechecking, runhistory.Rechecking, runhistory.ContentMismatch, runhistory.ContentMismatch} {
		settler.pollInstance(t.Context(), pending, req.instanceID, hashes)
		page, err := r.svc.SearchRunResults(t.Context(), id, runhistory.Query{})
		require.NoError(t, err)
		require.Len(t, page.Results, 1)
		require.Equal(t, want, page.Results[0].Recheck, "poll %d", i+1)
		if want == runhistory.ContentMismatch {
			require.Equal(t, int64(16384), page.Results[0].MissingBytes)
		}
	}
	require.Len(t, pending, 1)
	require.Equal(t, []string{"recheck:" + hash1}, sync.actions)
	require.Equal(t, 1, sync.fileReads)
}

func TestLibraryScanReportsRecheckAfterRunCloses(t *testing.T) {
	r := newFloorRig(t)
	sync := &settleFake{polls: polls(
		torrentAt(qbt.TorrentStateCheckingUp, .5, 0),
		torrentAt(qbt.TorrentStatePausedUp, 1, 0),
		torrentAt(qbt.TorrentStateUploading, 1, 0),
		torrentAt(qbt.TorrentStateStalledUp, 1, 0),
	)}
	settler := NewSettler(sync, nil)
	adder := NewAdder(&adderFake{}, nil, settler, nil, func(context.Context) int64 { return 0 }, func(context.Context, int, []string) {})
	check := linkCheck(t, 9, hash1)
	r.svc.injection = newInjectionStandIn(func(ctx context.Context, _ *CrossSeedRequest) (*CrossSeedResponse, error) {
		added := adder.Add(ctx, AddRequest{Check: check, Facts: AddFacts{LinkTree: true, SizeOnlyAlbum: true}})
		return &CrossSeedResponse{Success: added.Outcome == AddSettling, Results: []InstanceCrossSeedResult{
			{InstanceID: 42, Status: runresult.NoMatch},
			{InstanceID: r.instanceID, CrossSeedInstanceID: 9, Success: true, Status: runresult.AddedHardlink, recheck: added.Settled.recheck},
		}}, nil
	})
	run, err := r.svc.StartSearchRun(t.Context(), SearchRunOptions{InstanceID: r.instanceID})
	require.NoError(t, err)
	t.Cleanup(r.svc.CancelSearchRun)
	var req *pendingResume
	select {
	case req = <-settler.queue:
		r.svc.CancelSearchRun()
	case <-time.After(10 * time.Second):
		t.Fatal("Library Scan did not queue a recheck")
	}
	select {
	case <-r.svc.scheduleWake:
	case <-time.After(10 * time.Second):
		t.Fatal("Library Scan did not finish")
	}

	wantRecheck := func(status runhistory.RecheckStatus) {
		t.Helper()
		page, err := r.svc.SearchRunResults(t.Context(), run.ID, runhistory.Query{})
		require.NoError(t, err)
		require.Len(t, page.Results, 1)
		require.Equal(t, runresult.AddedHardlink.Code(), page.Results[0].Reason)
		require.Equal(t, r.instanceID, page.Results[0].InstanceID)
		require.Equal(t, 9, page.Results[0].CrossSeedInstanceID)
		require.Equal(t, status, page.Results[0].Recheck)
		require.Equal(t, r.sourceHash, page.Results[0].TorrentHash)
		list, err := r.svc.ListSearchRuns(t.Context(), r.instanceID, models.CrossSeedRunFilterAdded, 10, 0)
		require.NoError(t, err)
		require.Len(t, list.Runs, 1)
		require.Equal(t, 1, list.Runs[0].Counts.Added)
		require.Equal(t, map[string]int{string(status): 1}, list.Runs[0].RecheckCounts)
	}

	wantRecheck(runhistory.Rechecking)
	pending := map[string]*pendingResume{recheckResumeKey(req.instanceID, req.hash): req}
	for range 3 {
		settler.pollInstance(t.Context(), pending, req.instanceID, check.hashes)
	}
	wantRecheck(runhistory.Rechecking)
	settler.pollInstance(t.Context(), pending, req.instanceID, check.hashes)
	wantRecheck(runhistory.Seeding)
	require.Empty(t, pending)
	require.Equal(t, []string{"recheck:" + hash1, "resume:" + hash1}, sync.actions)
	require.Zero(t, sync.fileReads)
}

func TestLibraryRecheckExplainsStoppedCopiesWithoutResuming(t *testing.T) {
	const (
		have    = qbt.PieceStateAlreadyDownloaded
		missing = qbt.PieceStateNotDownloadYet
		track   = "Daybreak/01 - Tide.flac"
	)
	files := func(size int64, artwork int) qbt.TorrentFiles {
		return qbt.TorrentFiles{
			{Name: track, Size: size, Progress: .8, PieceRange: []int{0, 2}},
			{Name: "Daybreak/cover.jpg", Size: 8192, PieceRange: []int{artwork, artwork}},
		}
	}
	album := files(40960, 2)
	for _, tt := range []struct {
		name    string
		gate    SettleGate
		files   qbt.TorrentFiles
		pieces  []qbt.PieceState
		budget  int64
		left    int64
		readErr error
		want    runhistory.RecheckStatus
	}{
		{"missing track start even with zero budget", GateBudget, album, []qbt.PieceState{missing, have, missing}, 0, 16384, nil, runhistory.ContentMismatch},
		{"shared artwork in the first piece only", GateBudget, files(40960, 0), []qbt.PieceState{missing, have, have}, 0, 16384, nil, runhistory.OverBudget},
		{"full verification required", GateComplete, album, []qbt.PieceState{have, have, missing}, 0, 16384, nil, runhistory.Incomplete},
		{"missing piece map", GateComplete, album, nil, 0, 16384, errors.New("unavailable"), runhistory.Incomplete},
		{"truncated piece map exactly at budget", GateBudget, album, []qbt.PieceState{missing, have}, 16384, 16384, nil, runhistory.Incomplete},
		{"already blocked by linked file", GateBudget, album, []qbt.PieceState{missing, have, missing}, 65536, 16384, nil, runhistory.ContentMismatch},
		{"linked track with no size reported", GateComplete, files(0, 2), []qbt.PieceState{missing, have, missing}, 0, 16384, nil, runhistory.Incomplete},
		{"no missing bytes", GateVerify, album, []qbt.PieceState{missing, have, missing}, 0, 0, nil, runhistory.Incomplete},
	} {
		t.Run(tt.name, func(t *testing.T) {
			r := newLibraryRunListRig(t)
			id := r.finishedRun(t, time.Now(), 1)
			sync := &settleFake{
				polls:     polls(torrentAt(qbt.TorrentStateCheckingDl, .5, 32768), torrentAt(qbt.TorrentStateStoppedDl, .75, tt.left)),
				files:     map[string]qbt.TorrentFiles{hash1: tt.files},
				pieces:    map[string][]qbt.PieceState{hash1: tt.pieces},
				piecesErr: tt.readErr,
			}
			settler := NewSettler(sync, nil)
			hashes := []infohash.Hash{mustParseHash(t, hash1)}
			outcome := settler.Settle(withRecheckReporting(t.Context()), AddedTorrent{
				InstanceID: r.instanceID, Hashes: hashes, Gate: tt.gate, Budget: tt.budget, LinkedPaths: map[string]struct{}{track: {}},
			})
			history := r.svc.libraryRunHistory(&models.CrossSeedSearchRun{ID: id})
			history.Add(t.Context(), runhistory.Result{Reason: runresult.AddedHardlink, Recheck: outcome.recheck})
			history.Close(t.Context())
			require.Len(t, settler.queue, 1)
			req := <-settler.queue
			pending := map[string]*pendingResume{recheckResumeKey(req.instanceID, req.hash): req}
			for range 2 {
				settler.pollInstance(t.Context(), pending, req.instanceID, hashes)
			}
			require.Empty(t, pending)
			require.Equal(t, []string{"recheck:" + hash1}, sync.actions)
			if tt.left == 0 {
				require.Zero(t, sync.fileReads)
			} else {
				require.Equal(t, 1, sync.fileReads)
			}
			page, err := r.svc.SearchRunResults(t.Context(), id, runhistory.Query{})
			require.NoError(t, err)
			require.Len(t, page.Results, 1)
			require.Equal(t, tt.want, page.Results[0].Recheck)
			require.Equal(t, tt.left, page.Results[0].MissingBytes)
			require.Empty(t, page.Results[0].Detail)
		})
	}
}

func TestLibraryRecheckNeverCountsAnUnconfirmedSeed(t *testing.T) {
	r := newLibraryRunListRig(t)
	hashes := []infohash.Hash{mustParseHash(t, hash1)}
	for _, tc := range []struct {
		name     string
		polls    []settlePoll
		disabled bool
		want     runhistory.RecheckStatus
		missing  int64
	}{
		{name: "manual resume", disabled: true, want: runhistory.AutoResumeDisabled},
		{name: "removed during recheck", polls: polls(nil), want: runhistory.RecheckUnavailable},
		{name: "queued for upload", polls: polls(
			torrentAt(qbt.TorrentStateCheckingUp, .9, 0),
			torrentAt(qbt.TorrentStateStoppedUp, 1, 0),
			torrentAt(qbt.TorrentStateQueuedUp, 1, 0),
			torrentAt(qbt.TorrentStateQueuedUp, 1, 0),
		), want: runhistory.Resumed},
		{name: "resumed within budget", polls: polls(
			torrentAt(qbt.TorrentStateCheckingDl, .6, 8192),
			torrentAt(qbt.TorrentStateStoppedDl, .9, 4096),
			torrentAt(qbt.TorrentStateDownloading, .9, 4096),
			torrentAt(qbt.TorrentStateDownloading, .95, 2048),
		), want: runhistory.Resumed, missing: 2048},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := r.finishedRun(t, time.Now(), 1)
			settler := NewSettler(&settleFake{polls: tc.polls}, nil)
			outcome := settler.Settle(withRecheckReporting(t.Context()), AddedTorrent{
				InstanceID: r.instanceID, Hashes: hashes, Gate: GateBudget, Budget: 8192, SkipAutoResume: tc.disabled,
			})
			if tc.disabled {
				require.Empty(t, settler.queue)
			} else {
				require.Len(t, settler.queue, 1)
				req := <-settler.queue
				pending := map[string]*pendingResume{recheckResumeKey(req.instanceID, req.hash): req}
				for range tc.polls {
					settler.pollInstance(t.Context(), pending, req.instanceID, hashes)
				}
				require.Empty(t, pending)
			}
			history := r.svc.libraryRunHistory(&models.CrossSeedSearchRun{ID: id})
			history.Add(t.Context(), runhistory.Result{Reason: runresult.Added, Recheck: outcome.recheck})
			history.Close(t.Context())
			page, err := r.svc.SearchRunResults(t.Context(), id, runhistory.Query{})
			require.NoError(t, err)
			require.Len(t, page.Results, 1)
			require.Equal(t, tc.want, page.Results[0].Recheck)
			require.Equal(t, tc.missing, page.Results[0].MissingBytes)
		})
	}
}
