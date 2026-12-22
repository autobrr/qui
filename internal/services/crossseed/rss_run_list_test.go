// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"net/http"
	"sync"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/runhistory"
)

func TestRSSRunListHoldsCountsAndNoResults(t *testing.T) {
	const (
		unmatched = "Lantern.Coast.S02E04.1080p.WEB-DL.H.264-NOVA"
		matched   = "Amber.Lantern.S01E05.1080p.WEB-DL.H.265-KIRI"
	)
	local := qbt.Torrent{Hash: fakeHash("local"), Name: "Amber.Lantern.S01E05.1080p.WEB-DL.H.264-KIRI", TotalSize: 1_000_000, Progress: 1}
	rig := newRSSRunRig(t, []string{unmatched, matched}, http.StatusInternalServerError, local)

	run := rig.run(AutomationRunOptions{})

	list, err := rig.service.ListAutomationRuns(t.Context(), models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	require.Len(t, list.Runs, 1)
	require.Equal(t, runhistory.ClassCounts{Skipped: 1, Failed: 1}, list.Runs[0].Counts)
	require.Equal(t, runhistory.ReasonCounts{"skipped": {"no_match": 1}, "failed": {"download_failed": 1}}, list.Runs[0].ReasonCounts)
	require.Equal(t, models.CrossSeedRunFilterCounts{All: 1, Failed: 1}, list.FilterCounts)
	require.Equal(t, run.ID, list.Summary.LastRun.ID)
	require.Equal(t, 1, list.Summary.Failed7Days)
	require.False(t, list.HasOlder)

	body, err := json.Marshal(list)
	require.NoError(t, err)
	require.NotContains(t, string(body), `"results"`)
	require.NotContains(t, string(body), unmatched)
}

func TestRSSRunListWithNoRunsHasNoLastRun(t *testing.T) {
	rig := newRSSRunRig(t, nil, http.StatusInternalServerError)

	list, err := rig.service.ListAutomationRuns(t.Context(), models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	require.Empty(t, list.Runs)
	require.Nil(t, list.Summary.LastRun)
}

type rssRunStartsDuringList struct {
	*database.DB
	start func()
}

func (db *rssRunStartsDuringList) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	db.start()
	return db.DB.QueryRowContext(ctx, query, args...)
}

func TestRSSRunSummaryWhenANewRunStartsMidPage(t *testing.T) {
	ctx := t.Context()
	rig := newRSSRunRig(t, nil, http.StatusOK)
	first, err := rig.store.CreateRun(ctx, &models.CrossSeedRun{
		Mode: models.CrossSeedRunModeManual, Status: models.CrossSeedRunStatusFailed, StartedAt: time.Now().Add(-time.Minute),
	})
	require.NoError(t, err)
	var latest *models.CrossSeedRun
	db := &rssRunStartsDuringList{DB: rig.db, start: sync.OnceFunc(func() {
		latest, err = rig.store.CreateRun(ctx, &models.CrossSeedRun{Mode: models.CrossSeedRunModeManual, Status: models.CrossSeedRunStatusRunning})
		require.NoError(t, err)
	})}
	rig.service.automationStore, err = models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)

	page, err := rig.service.ListAutomationRuns(ctx, models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	require.NotNil(t, latest)
	require.Len(t, page.Runs, 1)
	require.Equal(t, first.ID, page.Runs[0].ID)
	require.Equal(t, &page.Runs[0], page.Summary.LastRun)

	filtered, err := rig.service.ListAutomationRuns(ctx, models.CrossSeedRunFilterFailed, 10, 0)
	require.NoError(t, err)
	require.Len(t, filtered.Runs, 1)
	require.Equal(t, first.ID, filtered.Runs[0].ID)
	require.Equal(t, latest.ID, filtered.Summary.LastRun.ID)
}
