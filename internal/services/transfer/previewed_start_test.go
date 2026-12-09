// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/automations"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

var readEndpoints = []string{"app/buildInfo", "app/getFreeSpaceAtPath", "app/preferences", "app/version", "app/webapiVersion",
	"auth/login", "sync/maindata", "torrents/categories", "torrents/export", "torrents/files", "torrents/info", "torrents/properties"}

type requests struct{ source, target map[string]int }

func callsOf(s *qbtstub.Server) map[string]int {
	out := map[string]int{"total": s.Requests()}
	for _, endpoint := range readEndpoints {
		out[endpoint] = s.Calls(endpoint)
	}
	return out
}

func (r *rig) readsOfQBittorrent() requests { return requests{callsOf(r.src), callsOf(r.dst)} }

func (r *rig) since(before requests) requests {
	now := r.readsOfQBittorrent()
	diff := func(a, b map[string]int) map[string]int {
		out := map[string]int{}
		for k, v := range b {
			if d := v - a[k]; d != 0 {
				out[k] = d
			}
		}
		return out
	}
	return requests{diff(before.source, now.source), diff(before.target, now.target)}
}

func newOccupiedRig(t *testing.T) *rig {
	t.Helper()
	r := newRig(t, func(c *transfer.Config) { c.PerSource = 1 })
	other := newShow(t, "Other.Show.S02.720p-GRP")
	write(t, filepath.Join(r.srcDir, "Other.Show.S02.720p-GRP"), other.files)
	r.src.Seed(other.data, r.srcPath())
	copying, held := make(chan struct{}), make(chan struct{})
	t.Cleanup(sync.OnceFunc(func() { close(held) }))
	var once sync.Once
	r.disk.onWrite = func(string) {
		once.Do(func() { close(copying) })
		<-held
	}
	_, err := r.svc.Start(t.Context(), r.request(other))
	require.NoError(t, err)
	<-copying
	return r
}

func (r *rig) rules() *automations.Service {
	r.t.Helper()
	rules := automations.NewService(automations.DefaultConfig(), r.instances, models.NewAutomationStore(r.db),
		models.NewAutomationActivityStore(r.db), nil, r.sync, nil, nil, nil, r.deps.Files)
	rules.SetTransferRunner(r.svc)
	_, err := r.sync.GetTorrentRefsFresh(r.t.Context(), r.source.ID, qbittorrent.TorrentRefFilter{})
	require.NoError(r.t, err)
	return rules
}

func nameIs(name string) *models.RuleCondition {
	return &models.RuleCondition{Field: models.FieldName, Operator: models.OperatorEqual, Value: name}
}

func (r *rig) transferRule(dryRun bool) *models.Automation {
	return &models.Automation{Owner: models.InstanceRuleOwner(r.source.ID), Name: "move", TrackerPattern: "*", Enabled: true, DryRun: dryRun, SortOrder: 2,
		Conditions: &models.ActionConditions{TransferToInstance: &models.TransferToInstanceAction{Enabled: true, TargetInstanceID: r.target.ID,
			Condition: nameIs(showName)}}}
}

func TestATransferRuleMovesATorrentThatAnEarlierRuleBroughtIntoItsFolder(t *testing.T) {
	q := newQueuedRig(t)
	r := q.rig
	pack := newPack(t)
	r.seed(pack)
	data, episode := singleFileTorrent(t, episode2, pack.files[episode2])
	write(t, filepath.Join(r.srcDir, "elsewhere"), map[string][]byte{episode2: pack.files[episode2]})
	r.src.Seed(data, r.srcPath("elsewhere"))
	store := models.NewAutomationStore(r.db)
	_, err := store.Create(t.Context(), &models.Automation{Owner: models.InstanceRuleOwner(r.source.ID), Name: "gather", TrackerPattern: "*", Enabled: true,
		SortOrder: 1, Conditions: &models.ActionConditions{Move: &models.MoveAction{Enabled: true, Path: r.srcPath(showName), Condition: nameIs(episode2)}}})
	require.NoError(t, err)
	_, err = store.Create(t.Context(), r.transferRule(false))
	require.NoError(t, err)

	require.NoError(t, r.rules().ApplyOnceForInstance(t.Context(), r.source.ID))

	require.Equal(t, []string{pack.hash}, memberHashes(r.get(2)), "the start takes the look")
	record := q.ran(2)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.ElementsMatch(t, []string{pack.hash, episode}, memberHashes(record), "the episode reads the files of the pack once it moved")
}

func TestATransferRuleTakesTheCategoryThatAnEarlierRuleOfTheRunSet(t *testing.T) {
	q := newQueuedRig(t)
	r := q.rig
	q.src.AddCategory("tv", q.srcPath())
	q.src.AddCategory("archive", q.srcPath())
	q.dst.AddCategory("tv", filepath.Join(q.dstDir, "tv"))
	q.dst.AddCategory("archive", filepath.Join(q.dstDir, "archive"))
	s := newShow(t, showName)
	q.seed(s)
	q.categoryAndTags(s.hash, "tv")
	store := models.NewAutomationStore(r.db)
	_, err := store.Create(t.Context(), &models.Automation{Owner: models.InstanceRuleOwner(r.source.ID), Name: "file", TrackerPattern: "*", Enabled: true,
		SortOrder: 1, Conditions: &models.ActionConditions{Category: &models.CategoryAction{Enabled: true, Category: "archive", Condition: nameIs(showName)}}})
	require.NoError(t, err)
	rule := r.transferRule(false)
	rule.Conditions.TransferToInstance.CategoryFromSource = true
	_, err = store.Create(t.Context(), rule)
	require.NoError(t, err)

	require.NoError(t, r.rules().ApplyOnceForInstance(t.Context(), r.source.ID))
	record := q.ran(2)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Contains(t, logOf(record), replanned+": the category of "+showName+" changed.")
	require.Equal(t, contents(s, "archive/"+showName), q.tree(q.dstDir))
	require.Equal(t, "archive", q.landedWith(q.dst, s.hash).category)
}

func TestATransferRuleStartsATransferThatAnEarlierRuleNoLongerRefuses(t *testing.T) {
	r := newOccupiedRig(t)
	pack := newPack(t)
	r.seed(pack)
	episode := r.seedEpisodeOf(pack, episode2)
	r.src.Edit(episode, func(t *qbtstub.Torrent) { t.InfohashV2 = strings.Repeat("ab", 32) })
	store := models.NewAutomationStore(r.db)
	_, err := store.Create(t.Context(), &models.Automation{Owner: models.InstanceRuleOwner(r.source.ID), Name: "drop", TrackerPattern: "*", Enabled: true,
		SortOrder: 1, Conditions: &models.ActionConditions{Delete: &models.DeleteAction{Enabled: true, Mode: models.DeleteModeKeepFiles, Condition: nameIs(episode2)}}})
	require.NoError(t, err)
	_, err = store.Create(t.Context(), r.transferRule(false))
	require.NoError(t, err)

	require.NoError(t, r.rules().ApplyOnceForInstance(t.Context(), r.source.ID))

	require.False(t, r.src.Has(episode))
	require.Equal(t, []string{pack.hash}, memberHashes(r.get(2)), "the run deleted the incomplete cross-seed that refused the Transfer in its plan")
}

func TestATransferRuleAsksQBittorrentNothingMoreThanItsDryRun(t *testing.T) {
	for _, crossSeed := range []bool{false, true} {
		ran := func(dryRun bool) requests {
			r := newOccupiedRig(t)
			pack := newPack(t)
			r.seed(pack)
			if crossSeed {
				r.seedEpisodeOf(pack, episode2)
			}
			rules := r.rules()
			rule := r.transferRule(dryRun)
			before := r.readsOfQBittorrent()
			activities, err := rules.ApplyRuleNow(t.Context(), r.source.ID, rule)
			require.NoError(t, err)
			require.NotEmpty(t, activities)
			return r.since(before)
		}

		require.Equal(t, ran(true), ran(false), "the start takes the check of the plan (cross-seed %v)", crossSeed)
	}
}

func TestAStartAfterAPreviewAsksQBittorrentNothing(t *testing.T) {
	user := qbittorrent.Actor{Kind: qbittorrent.ActorUser}
	for _, tc := range []struct {
		name  string
		write func(r *rig, pack, crossSeed string, other show) error
	}{
		{name: "no write"},
		{name: "a category of the source changes", write: func(r *rig, _, _ string, _ show) error {
			return r.sync.EditCategory(r.t.Context(), r.source.ID, "tv", "/elsewhere", user)
		}},
		{name: "a category of the target changes", write: func(r *rig, _, _ string, _ show) error {
			return r.sync.EditCategory(r.t.Context(), r.target.ID, "tv", "/elsewhere", user)
		}},
		{name: "the cross-seed that stays pauses", write: func(r *rig, _, crossSeed string, _ show) error {
			return r.sync.BulkAction(r.t.Context(), r.source.ID, []string{crossSeed}, "pause")
		}},
		{name: "the torrent of the Transfer gets a tag", write: func(r *rig, pack, _ string, _ show) error {
			return r.sync.AddTags(r.t.Context(), r.source.ID, []string{pack}, "seen")
		}},
		{name: "the torrent of the Transfer moves", write: func(r *rig, pack, _ string, _ show) error {
			return r.sync.SetLocation(r.t.Context(), r.source.ID, []string{pack}, r.srcPath("moved"), user)
		}},
		{name: "qui adds a torrent to the target", write: func(r *rig, _, _ string, other show) error {
			_, err := r.sync.AddTorrent(r.t.Context(), r.target.ID, other.data, map[string]string{"savepath": r.dstDir})
			return err
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newOccupiedRig(t)
			pack := newPack(t)
			r.seed(pack)
			crossSeed := r.seedEpisodeOf(pack, episode2)
			other := newShow(t, "Third.Show.S03.720p-GRP")
			write(t, filepath.Join(r.srcDir, "Third.Show.S03.720p-GRP"), other.files)
			r.src.Seed(other.data, r.srcPath())
			r.src.AddCategory("tv", r.srcPath())
			r.dst.AddCategory("tv", r.dstDir)
			req := r.request(pack)
			req.LeaveCrossSeeds = true
			preview, err := r.svc.Preview(t.Context(), req)
			require.NoError(t, err)

			if tc.write != nil {
				require.NoError(t, tc.write(r, pack.hash, crossSeed, other))
			}
			asked := func() [2]int {
				return [2]int{r.src.RequestsWithout("sync/maindata"), r.dst.RequestsWithout("sync/maindata")}
			}
			before := asked()
			id, err := r.svc.StartPreviewed(t.Context(), req, preview)

			require.NoError(t, err)
			require.Equal(t, before, asked(), "the start asks qBittorrent nothing; the sync after the write reads only sync/maindata")
			require.Equal(t, transfer.StateWaiting, r.get(id).State)
		})
	}
}

func TestAPreviewThatCannotBeUsedIsStale(t *testing.T) {
	r := newOccupiedRig(t)
	pack, other := newPack(t), newShow(t, "Third.Show.S03.720p-GRP")
	r.seed(pack)
	write(t, filepath.Join(r.srcDir, "Third.Show.S03.720p-GRP"), other.files)
	r.src.Seed(other.data, r.srcPath())
	req := r.request(pack)
	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)

	_, err = r.svc.StartPreviewed(t.Context(), r.request(other), preview)
	require.ErrorIs(t, err, transfer.ErrPlanStale, "a preview for another request")
	_, err = r.svc.StartPreviewed(t.Context(), req, preview)
	require.NoError(t, err)
	_, err = r.svc.StartPreviewed(t.Context(), req, preview)
	require.ErrorIs(t, err, transfer.ErrPlanStale, "a preview that a start took before")
}
