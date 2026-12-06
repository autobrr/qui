// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"net/http"
	"path"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

var fromSource = transfer.PlacementRequest{Category: transfer.FromSource(), TagsFromSource: true}

type landed struct {
	category string
	tags     []string
	managed  bool
}

func (r *rig) landedWith(server *qbtstub.Server, hash string) landed {
	r.t.Helper()
	var got landed
	server.Edit(hash, func(t *qbtstub.Torrent) { got = landed{category: t.Category, managed: t.AutoTMM} })
	got.tags = server.Tags(hash)
	return got
}

func (r *rig) categoryAndTags(hash, category string, tags ...string) {
	r.src.Edit(hash, func(t *qbtstub.Torrent) { t.Category, t.Tags = category, tags })
}

func TestTransferGivesEachTorrentTheCategoryAndTagsOfTheSource(t *testing.T) {
	r := newRig(t)
	r.dst.AutoManagement = true
	r.dst.AddCategory("tv", filepath.Join(r.dstDir, "tv"))
	s := newShow(t, showName)
	r.seed(s)
	crossSeed, crossSeedHash := crossSeedOf(t, s)
	r.src.Seed(crossSeed, r.srcPath())
	r.categoryAndTags(s.hash, "tv", "sonarr", "hd")
	r.categoryAndTags(crossSeedHash, "cross-seed/tv", "cross-seed", "hd")
	req := r.request(s)
	req.Placement = fromSource
	req.Placement.Tags = []string{"handover", "hd"}
	req.Options.After = transfer.AfterKeepSeeding

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Len(t, record.Members, 2)
	require.Equal(t, landed{category: "tv", tags: []string{"hd", "sonarr"}}, r.landedWith(r.src, s.hash), "the source keeps its own")
	require.Equal(t, landed{category: "cross-seed/tv", tags: []string{"cross-seed", "hd"}}, r.landedWith(r.src, crossSeedHash))
	require.Equal(t, contents(s, path.Join("tv", showName)), tree(t, r.dstDir), "the files of the group land in the folder of the picked torrent")
	require.Equal(t, landed{category: "tv", tags: []string{"handover", "hd", "sonarr"}, managed: true}, r.landedWith(r.dst, s.hash))
	require.Equal(t, landed{category: "cross-seed/tv", tags: []string{"cross-seed", "handover", "hd"}}, r.landedWith(r.dst, crossSeedHash),
		"the cross-seed keeps its own category and tags, and stays on manual management, because its category has another folder")
	require.Equal(t, []string{"cross-seed", "handover", "hd"}, r.dst.AddedTags(crossSeedHash), "each tag goes to the target once")
	require.True(t, r.seeding(r.target.ID, crossSeedHash))
}

func TestTransferCreatesACategoryThatTheTargetLacks(t *testing.T) {
	for _, tc := range []struct {
		name  string
		has   bool
		named []string
	}{
		{name: "the target lacks the category", named: []string{"tv/4k"}},
		{name: "the target has the category", has: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			if tc.has {
				r.dst.AddCategory("tv/4k", "")
			}
			s := newShow(t, showName)
			r.seed(s)
			r.categoryAndTags(s.hash, "tv/4k")
			req := r.request(s)
			req.Placement = fromSource

			summary, err := r.svc.Summary(t.Context(), req)
			require.NoError(t, err)
			require.ElementsMatch(t, tc.named, summary.NewCategories)

			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, landed{category: "tv/4k"}, r.landedWith(r.dst, s.hash))
			categories, err := r.sync.GetCategories(t.Context(), r.target.ID)
			require.NoError(t, err)
			require.Contains(t, categories, "tv/4k")
		})
	}
}

func TestTransferLandsATorrentWithoutACategoryWithoutOne(t *testing.T) {
	r := newRig(t)
	r.dst.AutoManagement = true
	s := newShow(t, showName)
	r.seed(s)
	req := r.request(s)
	req.Placement = fromSource

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, contents(s, showName), tree(t, r.dstDir))
	require.Equal(t, landed{managed: true}, r.landedWith(r.dst, s.hash))
}

func TestTransferGivesATorrentOnTheCrossSeedInstanceNoCategoryOrTags(t *testing.T) {
	r := newRig(t)
	cs := r.withCrossSeedInstance()
	s := newShow(t, showName)
	r.seed(s)
	crossSeed, crossSeedHash := crossSeedOf(t, s)
	r.src.Seed(crossSeed, r.srcPath())
	r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.AddedOn = 200 })
	r.src.Edit(crossSeedHash, func(t *qbtstub.Torrent) { t.AddedOn = 100 })
	r.categoryAndTags(s.hash, "tv", "sonarr")
	r.categoryAndTags(crossSeedHash, "cross-seed", "cross-seed")
	req := r.request(s)
	req.Placement = fromSource
	req.Placement.Tags = []string{"handover"}

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, landed{category: "cross-seed", tags: []string{"cross-seed", "handover"}}, r.landedWith(r.dst, crossSeedHash))
	require.Len(t, cs.requests, 1)
	for _, m := range record.Members {
		if m.TargetInstanceID == cs.inst.ID {
			require.Equal(t, s.hash, m.Hash.String())
			require.Empty(t, m.Placement.Category)
			require.Empty(t, m.Placement.Tags)
		}
	}
}

func TestRetryReadsTheCategoryAndTagsOfTheSourceAgain(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.categoryAndTags(s.hash, "tv", "sonarr")
	r.dst.Reject = http.StatusInternalServerError
	req := r.request(s)
	req.Placement = fromSource
	failed := r.run(req)
	require.NoError(t, r.svc.Cancel(t.Context(), failed.ID))
	r.svc.Wait()
	require.Equal(t, transfer.StateCancelled, r.get(failed.ID).State)
	r.dst.Reject = 0
	r.categoryAndTags(s.hash, "film", "radarr")
	r.restart()
	require.Equal(t, &transfer.Choices{Placement: fromSource}, r.get(failed.ID).Options.Choices, "the record keeps the choice across a restart")

	id, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	record := r.get(id)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, landed{category: "film", tags: []string{"radarr"}}, r.landedWith(r.dst, s.hash))
}
