// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"cmp"
	"context"
	"slices"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/pkg/infohash"
)

type transfers struct {
	mu         sync.Mutex
	started    []transfer.Request
	previewed  []bool
	previews   []transfer.Request
	startErr   map[string]error
	previewErr map[string]error
	preview    map[string]*transfer.Preview
	onStart    func()
	onPreview  func()
	refuses    func(hash string) error
}

func (f *transfers) Start(ctx context.Context, req transfer.Request) (int64, error) {
	return f.start(ctx, req, false)
}

func (f *transfers) StartPreviewed(ctx context.Context, req transfer.Request, preview *transfer.Preview) (int64, error) {
	return f.start(ctx, req, preview != nil)
}

func (f *transfers) start(ctx context.Context, req transfer.Request, previewed bool) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.started = append(f.started, req)
	f.previewed = append(f.previewed, previewed)
	if f.onStart != nil {
		f.onStart()
	}
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	if err := f.startErr[req.Hash]; err != nil {
		return 0, err
	}
	return int64(len(f.started)), nil
}

func (f *transfers) Preview(ctx context.Context, req transfer.Request) (*transfer.Preview, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.previews = append(f.previews, req)
	if f.onPreview != nil {
		f.onPreview()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if f.refuses != nil {
		if err := f.refuses(req.Hash); err != nil {
			return nil, err
		}
	}
	if err := cmp.Or(f.startErr[req.Hash], f.previewErr[req.Hash]); err != nil {
		return nil, err
	}
	if preview, ok := f.preview[req.Hash]; ok {
		return preview, nil
	}
	way := req.Options.ForcedWay
	if way == "" {
		way = transfer.WaySFTP
	}
	return &transfer.Preview{Way: way, Bytes: 10, Members: members(req.Hash)}, nil
}

func (f *transfers) asked() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, 0, len(f.previews))
	for _, req := range f.previews {
		out = append(out, req.Hash)
	}
	slices.Sort(out)
	return out
}

func (f *transfers) hashes() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, 0, len(f.started))
	for _, req := range f.started {
		out = append(out, req.Hash)
	}
	slices.Sort(out)
	return out
}

func transferRig(t *testing.T, torrents string) (*Service, *database.DB, *transfers, []int) {
	t.Helper()
	svc, db, instanceIDs := newStubService(t, nil, newStubQbt(t, torrents), newStubQbt(t, `{}`))
	runner := &transfers{}
	svc.SetTransferRunner(runner)
	return svc, db, runner, instanceIDs
}

func transferRule(id, target int, action models.TransferToInstanceAction) *models.Automation {
	action.Enabled, action.TargetInstanceID = true, target
	return &models.Automation{ID: id, Name: "move old seeds", TrackerPattern: "*", Enabled: true, SortOrder: id,
		Conditions: &models.ActionConditions{TransferToInstance: &action}}
}

func transferActivities(t *testing.T, svc *Service, instanceID int, activities []*models.AutomationActivity) []stepActivityView {
	t.Helper()
	return viewActivities(t, svc, instanceID, slices.DeleteFunc(slices.Clone(activities), func(a *models.AutomationActivity) bool {
		return a.Action != models.ActivityActionTransferredToInstance
	}))
}

func storedTransferActivities(t *testing.T, db *database.DB, instanceID int) []models.AutomationActivity {
	t.Helper()
	rows, err := db.QueryContext(t.Context(), `SELECT hash, torrent_name, rule_id, rule_name, outcome, reason FROM automation_activity
		WHERE instance_id = ? AND action = ? ORDER BY id`, instanceID, models.ActivityActionTransferredToInstance)
	require.NoError(t, err)
	defer rows.Close()
	var out []models.AutomationActivity
	for rows.Next() {
		var a models.AutomationActivity
		require.NoError(t, rows.Scan(&a.Hash, &a.TorrentName, &a.RuleID, &a.RuleName, &a.Outcome, &a.Reason))
		out = append(out, a)
	}
	require.NoError(t, rows.Err())
	return out
}

func count(hashes []string, hash string) int {
	n := 0
	for _, h := range hashes {
		if h == hash {
			n++
		}
	}
	return n
}

func mustHash(s string) infohash.Hash {
	hash, err := infohash.Parse(s)
	if err != nil {
		panic(err)
	}
	return hash
}

func members(hashes ...string) []transfer.Member {
	out := make([]transfer.Member, len(hashes))
	for i, hash := range hashes {
		out[i].Hash = mustHash(hash)
	}
	return out
}
