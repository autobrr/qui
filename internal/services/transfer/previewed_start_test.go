// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"context"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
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
	r := newOccupiedRig(t)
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

	require.ElementsMatch(t, []string{pack.hash, episode}, memberHashes(r.get(2)), "the episode reads the files of the pack once it moved")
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

func TestAStartAfterAPreviewChecksAgainAfterAWriteOfQuiOnItsTorrents(t *testing.T) {
	user := qbittorrent.Actor{Kind: qbittorrent.ActorUser}
	for _, tc := range []struct {
		name   string
		write  func(r *rig, crossSeed, other string) error
		checks bool
	}{
		{name: "a category of the source changes", checks: true, write: func(r *rig, _, _ string) error {
			return r.sync.EditCategory(r.t.Context(), r.source.ID, "tv", "/elsewhere", user)
		}},
		{name: "a category of the target changes", checks: true, write: func(r *rig, _, _ string) error {
			return r.sync.EditCategory(r.t.Context(), r.target.ID, "tv", "/elsewhere", user)
		}},
		{name: "the cross-seed that stays pauses", checks: true, write: func(r *rig, crossSeed, _ string) error {
			return r.sync.BulkAction(r.t.Context(), r.source.ID, []string{crossSeed}, "pause")
		}},
		{name: "another torrent of the source gets a tag", write: func(r *rig, _, other string) error {
			return r.sync.AddTags(r.t.Context(), r.source.ID, []string{other}, "seen")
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

			require.NoError(t, tc.write(r, crossSeed, other.hash))
			before := r.readsOfQBittorrent()
			_, err = r.svc.StartPreviewed(t.Context(), req, preview)
			require.NoError(t, err)

			asked := r.since(before)
			if tc.checks {
				require.Positive(t, asked.target["app/webapiVersion"], "the Start checks the Transfer again")
				return
			}
			asked.source["total"] -= asked.source["sync/maindata"]
			delete(asked.source, "sync/maindata")
			require.Equal(t, requests{map[string]int{"total": 0}, map[string]int{}}, asked,
				"the Start asks qBittorrent nothing; the sync after the write reads only sync/maindata")
		})
	}
}

func TestAStartAfterAPreviewTakesTheTagsThatTheSourceGotSince(t *testing.T) {
	r := newOccupiedRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.categoryAndTags(s.hash, "tv", "sonarr")
	req := r.request(s)
	req.Placement = fromSource
	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)

	require.NoError(t, r.sync.AddTags(t.Context(), r.source.ID, []string{s.hash}, "kept"))
	id, err := r.svc.StartPreviewed(t.Context(), req, preview)
	require.NoError(t, err)

	require.ElementsMatch(t, []string{"kept", "sonarr"}, r.get(id).Members[0].Placement.Tags)

	closed := r.sync.LastWriteOn(r.source.ID, hashes(s.hash))
	require.NoError(t, r.sync.AddTags(t.Context(), r.source.ID, []string{s.hash}, "later"))
	require.Equal(t, closed, r.sync.LastWriteOn(r.source.ID, hashes(s.hash)), "the start closed its plan, so qui keeps no later write")
	runtime.KeepAlive(preview)
}

func TestAStartAfterAPreviewRefusesATorrentThatQuiAddedToTheTargetSince(t *testing.T) {
	r := newOccupiedRig(t)
	pack := newPack(t)
	r.seed(pack)
	req := r.request(pack)
	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)

	_, err = r.sync.AddTorrent(t.Context(), r.target.ID, pack.data, map[string]string{"savepath": r.dstDir})
	require.NoError(t, err)
	_, err = r.svc.StartPreviewed(t.Context(), req, preview)

	require.ErrorContains(t, err, "Already on the target")
}

type waitingCtx struct {
	context.Context
	waits func()
}

func (c waitingCtx) Done() <-chan struct{} {
	c.waits()
	return c.Context.Done()
}

func TestAStartAfterAPreviewFindsATorrentThatAWriteBroughtIntoItsFolderWhileItWaited(t *testing.T) {
	r := newOccupiedRig(t)
	pack := newPack(t)
	r.seed(pack)
	data, episode := singleFileTorrent(t, episode2, pack.files[episode2])
	write(t, filepath.Join(r.srcDir, "elsewhere"), map[string][]byte{episode2: pack.files[episode2]})
	r.src.Seed(data, r.srcPath("elsewhere"))
	req := r.request(pack)
	preview, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)
	release, err := r.sync.Admit(t.Context(), r.source.ID,
		qbittorrent.Change{Kind: qbittorrent.ChangeSetLocation}.On([]string{episode}), qbittorrent.Actor{Kind: qbittorrent.ActorUser})
	require.NoError(t, err)
	r.src.Edit(episode, func(t *qbtstub.Torrent) { t.SavePath = r.srcPath(showName) })

	waiting := make(chan struct{})
	ctx := waitingCtx{Context: t.Context(), waits: sync.OnceFunc(func() { close(waiting) })}
	started := make(chan int64, 1)
	go func() {
		id, err := r.svc.StartPreviewed(ctx, req, preview)
		assert.NoError(t, err)
		started <- id
	}()
	<-waiting
	release()

	require.ElementsMatch(t, []string{pack.hash, episode}, memberHashes(r.get(<-started)), "the episode reads the files of the pack once the move ended")
}
