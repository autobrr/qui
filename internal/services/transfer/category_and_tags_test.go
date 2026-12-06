// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"path"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/dbinterface"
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
	require.Equal(t, landed{category: "tv", tags: []string{"handover", "hd", "sonarr"}}, r.landedWith(r.dst, s.hash),
		"the picked torrent stays on manual management, so that qBittorrent never moves the files that its cross-seed reads")
	require.Equal(t, landed{category: "cross-seed/tv", tags: []string{"cross-seed", "handover", "hd"}}, r.landedWith(r.dst, crossSeedHash),
		"the cross-seed keeps its own category and tags, and stays on manual management, because its category has another folder")
	require.Equal(t, []string{"cross-seed", "handover", "hd"}, r.dst.AddedTags(crossSeedHash), "each tag goes to the target once")
	require.True(t, r.seeding(r.target.ID, crossSeedHash))
}

func TestTransferPutsAGroupOnAutomaticManagementOnlyWhenEachCategoryFolderIsWhereItLands(t *testing.T) {
	for _, tc := range []struct {
		name              string
		crossSeedCategory string
		managed           bool
	}{
		{name: "both torrents have the category of the folder", crossSeedCategory: "tv", managed: true},
		{name: "the cross-seed has a category with another folder", crossSeedCategory: "cross-seed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			r.dst.AutoManagement = true
			r.dst.AddCategory("tv", filepath.Join(r.dstDir, "tv"))
			s := newShow(t, showName)
			r.seed(s)
			crossSeed, crossSeedHash := crossSeedOf(t, s)
			r.src.Seed(crossSeed, r.srcPath())
			r.categoryAndTags(s.hash, "tv")
			r.categoryAndTags(crossSeedHash, tc.crossSeedCategory)
			req := r.request(s)
			req.Placement = fromSource

			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, landed{category: "tv", managed: tc.managed}, r.landedWith(r.dst, s.hash))
			require.Equal(t, landed{category: tc.crossSeedCategory, managed: tc.managed}, r.landedWith(r.dst, crossSeedHash))
		})
	}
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

func TestRetryOfATemporaryFailureLandsTheCategoryAndTagsThatTheSourceHasAtTheRetry(t *testing.T) {
	for _, tc := range []struct {
		name     string
		category string
		tag      string
		managed  bool
	}{
		{name: "the source changed its tags", category: "tv", tag: "radarr", managed: true},
		{name: "the source changed its category", category: "movies", tag: "radarr"},
		{name: "the source changed only its category", category: "movies", tag: "sonarr"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			r.dst.AutoManagement = true
			r.dst.AddCategory("tv", filepath.Join(r.dstDir, "tv"))
			s := newShow(t, showName)
			r.seed(s)
			r.categoryAndTags(s.hash, "tv", "sonarr")
			req := r.request(s)
			req.Placement = fromSource
			r.dst.Reject = http.StatusInternalServerError
			failed := r.run(req)
			require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
			r.dst.Reject = 0
			r.categoryAndTags(s.hash, tc.category, tc.tag)

			id, err := r.svc.Retry(t.Context(), failed.ID)
			require.NoError(t, err)
			require.Equal(t, failed.ID, id, "the same Transfer runs again")
			r.svc.Wait()

			record := r.get(id)
			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, contents(s, path.Join("tv", showName)), tree(t, r.dstDir), "the save path of the first start stays")
			require.Equal(t, landed{category: tc.category, tags: []string{tc.tag}, managed: tc.managed}, r.landedWith(r.dst, s.hash),
				"a torrent whose category has another folder stays on manual management")
			require.Equal(t, tc.category, record.Members[0].Placement.Category, "the details show what the target has")
			require.Equal(t, []string{tc.tag}, record.Members[0].Placement.Tags)
			require.Equal(t, tc.managed, record.Members[0].Placement.AutoTMM)
		})
	}
}

func TestTransferRefusesACategoryWithAFolderThatLeadsOutOfTheSaveFolder(t *testing.T) {
	for _, category := range []string{"../../x", `..\..\x`, "tv/../../x", "tv/ ../x", "..."} {
		t.Run(category, func(t *testing.T) {
			r := newRig(t)
			r.dst.AutoManagement = true
			s := newShow(t, showName)
			r.seed(s)
			r.categoryAndTags(s.hash, category)
			req := r.request(s)
			req.Placement = fromSource

			_, err := r.svc.Start(t.Context(), req)

			var refusal *transfer.RefusalError
			require.ErrorAs(t, err, &refusal)
			require.Contains(t, refusal.Reason, "has a folder named . or ..")
			require.Zero(t, r.dst.Writes("torrents/add"))
			require.Empty(t, tree(t, r.dstDir))
		})
	}
}

func TestTransferTakesACategoryWithDotsInAFolderName(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.categoryAndTags(s.hash, "tv../..4k")
	req := r.request(s)
	req.Placement = fromSource

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, landed{category: "tv../..4k"}, r.landedWith(r.dst, s.hash))
}

func TestRetryStopsAtACategoryWithAFolderThatLeadsOutOfTheSaveFolder(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.categoryAndTags(s.hash, "tv")
	req := r.request(s)
	req.Placement = fromSource
	r.dst.Reject = http.StatusInternalServerError
	failed := r.run(req)
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	r.dst.Reject = 0
	r.categoryAndTags(s.hash, `..\..\x`)

	_, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	record := r.get(failed.ID)
	require.Equal(t, transfer.StateFailed, record.State)
	require.Contains(t, record.FailureReason, "has a folder named . or ..")
	require.False(t, r.dst.Has(s.hash))
}

func TestRetryKeepsTheLabelsOfATorrentThatTheTargetAlreadyHas(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.categoryAndTags(s.hash, "tv", "sonarr")
	req := r.request(s)
	req.Placement = fromSource
	r.dst.ListAfterSyncs = 21
	failed := r.run(req)
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	require.True(t, r.dst.Has(s.hash), "the target took the add before the Transfer failed")
	r.categoryAndTags(s.hash, "movies", "radarr")

	id, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	require.Equal(t, failed.ID, id, "the same Transfer runs again")
	r.svc.Wait()

	record := r.get(id)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, landed{category: "tv", tags: []string{"sonarr"}}, r.landedWith(r.dst, s.hash))
	require.Equal(t, "tv", record.Members[0].Placement.Category, "the details show what the target has")
	require.Equal(t, []string{"sonarr"}, record.Members[0].Placement.Tags)
}

func TestRetryPutsTheWholeGroupOnManualManagementWhenACategoryOfTheSourceChanged(t *testing.T) {
	r := newRig(t)
	r.dst.AutoManagement = true
	r.dst.AddCategory("tv", filepath.Join(r.dstDir, "tv"))
	s := newShow(t, showName)
	r.seed(s)
	crossSeed, crossSeedHash := crossSeedOf(t, s)
	r.src.Seed(crossSeed, r.srcPath())
	r.categoryAndTags(s.hash, "tv")
	r.categoryAndTags(crossSeedHash, "tv")
	req := r.request(s)
	req.Placement = fromSource
	r.dst.Reject = http.StatusInternalServerError
	failed := r.run(req)
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	r.dst.Reject = 0
	r.categoryAndTags(crossSeedHash, "movies")

	_, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	record := r.get(failed.ID)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, landed{category: "tv"}, r.landedWith(r.dst, s.hash))
	require.Equal(t, landed{category: "movies"}, r.landedWith(r.dst, crossSeedHash))
	for _, m := range record.Members {
		require.False(t, m.Placement.AutoTMM, "the details of %s show what the target has", m.Name)
	}
}

type failSecondPlacement struct {
	dbinterface.Querier
	armed *atomic.Bool
}

func (f failSecondPlacement) BeginTx(ctx context.Context, opts *sql.TxOptions) (dbinterface.TxQuerier, error) {
	tx, err := f.Querier.BeginTx(ctx, opts)
	if err != nil || !f.armed.Load() {
		return tx, err
	}
	return &placementTx{TxQuerier: tx, armed: f.armed}, nil
}

type placementTx struct {
	dbinterface.TxQuerier
	armed  *atomic.Bool
	writes int
}

func (p *placementTx) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if strings.Contains(query, "SET placement_json") {
		if p.writes++; p.writes == 2 && p.armed.CompareAndSwap(true, false) {
			return nil, errors.New("database is locked")
		}
	}
	return p.TxQuerier.ExecContext(ctx, query, args...)
}

func TestRetrySavesTheLabelsOfTheWholeGroupOrNone(t *testing.T) {
	r := newRig(t)
	var armed atomic.Bool
	r.restartOn(failSecondPlacement{Querier: r.db, armed: &armed})
	r.dst.AutoManagement = true
	r.dst.AddCategory("tv", filepath.Join(r.dstDir, "tv"))
	s := newShow(t, showName)
	r.seed(s)
	crossSeed, crossSeedHash := crossSeedOf(t, s)
	r.src.Seed(crossSeed, r.srcPath())
	r.categoryAndTags(s.hash, "tv")
	r.categoryAndTags(crossSeedHash, "tv")
	req := r.request(s)
	req.Placement = fromSource
	r.dst.Reject = http.StatusInternalServerError
	failed := r.run(req)
	require.Equal(t, transfer.FailureTemporary, failed.FailureClass, failed.FailureReason)
	planned := r.get(failed.ID).Members
	r.dst.Reject = 0
	r.categoryAndTags(crossSeedHash, "movies")
	armed.Store(true)

	_, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	record := r.get(failed.ID)
	require.Equal(t, transfer.FailureTemporary, record.FailureClass, record.FailureReason)
	require.Contains(t, record.FailureReason, "database is locked")
	require.Equal(t, planned, record.Members, "a failed save changes no torrent of the group")
	require.False(t, r.dst.Has(s.hash))

	_, err = r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	record = r.get(failed.ID)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, landed{category: "tv"}, r.landedWith(r.dst, s.hash))
	require.Equal(t, landed{category: "movies"}, r.landedWith(r.dst, crossSeedHash))
	for _, m := range record.Members {
		require.False(t, m.Placement.AutoTMM, "the details of %s show what the target has", m.Name)
	}
}

func TestTransferChecksTheCategoryThatEachTorrentGets(t *testing.T) {
	for _, tc := range []struct {
		name          string
		pickedAddedOn int64
		routedRefused bool
	}{
		{name: "a cross-seed on the Cross-seed instance gets no category, so its category does not count", pickedAddedOn: 100},
		{name: "the category of the picked torrent picks the folder, also when it goes to the Cross-seed instance", pickedAddedOn: 300, routedRefused: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			cs := r.withCrossSeedInstance()
			s := newShow(t, showName)
			r.seed(s)
			crossSeed, crossSeedHash := crossSeedOf(t, s)
			r.src.Seed(crossSeed, r.srcPath())
			r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.AddedOn = tc.pickedAddedOn })
			r.src.Edit(crossSeedHash, func(t *qbtstub.Torrent) { t.AddedOn = 200 })
			routed := crossSeedHash
			if tc.routedRefused {
				routed = s.hash
			}
			r.categoryAndTags(routed, "../../x")
			req := r.request(s)
			req.Placement = fromSource

			if tc.routedRefused {
				_, err := r.svc.Start(t.Context(), req)
				var refusal *transfer.RefusalError
				require.ErrorAs(t, err, &refusal)
				require.Contains(t, refusal.Reason, "has a folder named . or ..")
				require.Zero(t, r.dst.Writes("torrents/add"))
				return
			}
			record := r.run(req)
			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Len(t, cs.requests, 1)
			require.Equal(t, contents(s, showName), tree(t, r.dstDir))
		})
	}
}

func TestTransferRefusesACrossSeedOnTheTargetWithACategoryThatLeadsOutOfTheSaveFolder(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	crossSeed, crossSeedHash := crossSeedOf(t, s)
	r.src.Seed(crossSeed, r.srcPath())
	r.categoryAndTags(s.hash, "tv")
	r.categoryAndTags(crossSeedHash, `..\..\x`)
	req := r.request(s)
	req.Placement = fromSource

	_, err := r.svc.Start(t.Context(), req)

	var refusal *transfer.RefusalError
	require.ErrorAs(t, err, &refusal)
	require.Contains(t, refusal.Reason, "has a folder named . or ..")
	require.Zero(t, r.dst.Writes("torrents/add"))
}
