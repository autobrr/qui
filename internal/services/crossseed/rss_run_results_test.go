// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

type rssRunRig struct {
	t           *testing.T
	db          *database.DB
	service     *Service
	store       *models.CrossSeedStore
	feed        *httptest.Server
	indexer     int
	target      int
	downloading chan struct{}
	feedReads   *atomic.Int32
	feedRound   *atomic.Int32
	live        chan activity.Event
}

type liveEvents chan activity.Event

func (l liveEvents) Publish(ev activity.Event) {
	select {
	case l <- ev:
	default:
	}
}

func newRSSRunRig(t *testing.T, items []string, downloadStatus int, local ...qbt.Torrent) *rssRunRig {
	t.Helper()
	const instanceID = 31
	ctx := t.Context()

	db := testdb.NewMigratedSQLite(t, "rss-run-results")
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	for _, value := range []string{"Indexer", "https://indexer.example.invalid"} {
		_, err := db.ExecContext(ctx, "INSERT INTO string_pool (value) VALUES (?) ON CONFLICT DO NOTHING", value)
		require.NoError(t, err)
	}
	var indexerID int
	require.NoError(t, db.QueryRowContext(ctx, `
		INSERT INTO torznab_indexers (name_id, base_url_id, api_key_encrypted, backend)
		VALUES ((SELECT id FROM string_pool WHERE value = 'Indexer'), (SELECT id FROM string_pool WHERE value = 'https://indexer.example.invalid'), 'key', 'jackett')
		RETURNING id`).Scan(&indexerID))

	downloading := make(chan struct{}, 1)
	feedReads, feedRound := &atomic.Int32{}, &atomic.Int32{}
	mux := http.NewServeMux()
	feed := httptest.NewServer(mux)
	t.Cleanup(feed.Close)
	mux.HandleFunc("GET /dl/", func(w http.ResponseWriter, r *http.Request) {
		if downloadStatus == 0 {
			downloading <- struct{}{}
			<-r.Context().Done()
			return
		}
		if downloadStatus != http.StatusOK {
			w.WriteHeader(downloadStatus)
			return
		}
		w.Header().Set("Content-Type", "application/x-bittorrent")
		_, _ = w.Write([]byte("d4:infod4:name4:itemee"))
	})
	mux.HandleFunc("GET /", func(w http.ResponseWriter, _ *http.Request) {
		feedReads.Add(1)
		round := feedRound.Load()
		w.Header().Set("Content-Type", "application/rss+xml")
		_, _ = fmt.Fprint(w, `<rss version="2.0"><channel><title>Indexer</title>`)
		for i, title := range items {
			_, _ = fmt.Fprintf(w, `<item><title>%s</title><guid>guid-%d-%d</guid><size>1000000</size>
				<enclosure url="%s/dl/secret-path/item.torrent?apikey=fake-prowlarr-apikey&amp;jackett_apikey=fake-jackett-apikey&amp;passkey=fake-tracker-passkey&amp;t=opaque-secret" length="1000000" type="application/x-bittorrent" /></item>`, title, round, i, feed.URL)
		}
		_, _ = fmt.Fprint(w, `</channel></rss>`)
	})

	files := make(map[string]qbt.TorrentFiles, len(local))
	for _, torrent := range local {
		files[torrent.Hash] = qbt.TorrentFiles{{Name: torrent.Name + ".mkv", Size: torrent.TotalSize}}
	}
	instance := &models.Instance{ID: instanceID, Name: "main", IsActive: true}
	live := make(chan activity.Event, 16)
	service := testService(t, Parts{
		Instances:      &fakeInstanceStore{instances: map[int]*models.Instance{instanceID: instance}},
		Sync:           newFakeSyncManager(instance, local, files),
		CrossSeedStore: store,
		RunHistory:     runhistory.New(db, liveEvents(live)),
		Settings:       store,
		Torznab: jackett.NewService(&gettableIndexerStore{indexers: []*models.TorznabIndexer{
			{ID: indexerID, Name: "Indexer", Enabled: true, BaseURL: feed.URL, Backend: models.TorznabBackendNative},
		}}, jackett.WithMinRequestInterval(time.Millisecond)),
	})
	return &rssRunRig{t: t, db: db, service: service, store: store, feed: feed, indexer: indexerID, target: instanceID, downloading: downloading, feedReads: feedReads, feedRound: feedRound, live: live}
}

func (r *rssRunRig) run(opts AutomationRunOptions) *models.CrossSeedRun {
	r.t.Helper()
	return r.runContext(r.t.Context(), opts)
}

func (r *rssRunRig) runContext(runCtx context.Context, opts AutomationRunOptions) *models.CrossSeedRun {
	r.t.Helper()
	ctx := r.t.Context()
	run, err := r.store.CreateRun(ctx, &models.CrossSeedRun{TriggeredBy: "test", Mode: models.CrossSeedRunModeManual, Status: models.CrossSeedRunStatusRunning, StartedAt: time.Now().UTC(), DryRun: opts.DryRun})
	require.NoError(r.t, err)
	_, _ = r.service.executeAutomationRun(runCtx, run, &models.CrossSeedAutomationSettings{
		TargetInstanceIDs: []int{r.target},
		TargetIndexerIDs:  []int{r.indexer},
	}, opts)
	list, err := r.service.ListAutomationRuns(ctx, models.CrossSeedRunFilterAll, 1, 0)
	require.NoError(r.t, err)
	require.Len(r.t, list.Runs, 1)
	return list.Runs[0].CrossSeedRun
}

func (r *rssRunRig) watchLive(ctx context.Context, cancel context.CancelFunc, ready <-chan struct{}, filter models.CrossSeedRunFilter, done func(*AutomationRunList) bool) <-chan *AutomationRunList {
	found := make(chan *AutomationRunList, 1)
	go func() {
		defer cancel()
		select {
		case <-ready:
		case <-ctx.Done():
			return
		}
		giveUp := time.After(10 * time.Second)
		for {
			select {
			case ev := <-r.live:
				if ev.Kind != activity.KindRunResults {
					continue
				}
			case <-giveUp:
				return
			case <-ctx.Done():
				return
			}
			list, err := r.service.ListAutomationRuns(r.t.Context(), filter, 1, 0)
			if err == nil && done(list) {
				found <- list
				return
			}
		}
	}()
	return found
}

func runResultLines(t *testing.T, service *Service, runID int64) []runhistory.Line {
	t.Helper()
	page, err := service.AutomationRunResults(t.Context(), runID, runhistory.Query{Limit: runhistory.MaxPageLimit})
	require.NoError(t, err)
	return page.Results
}

type rssRunRow struct {
	Title  string
	Class  string
	Reason string
}

func (r *rssRunRig) rows(run *models.CrossSeedRun) []rssRunRow {
	r.t.Helper()
	lines := runResultLines(r.t, r.service, run.ID)
	rows := make([]rssRunRow, 0, len(lines))
	for _, line := range lines {
		rows = append(rows, rssRunRow{Title: line.Title, Class: string(line.Class), Reason: line.Reason})
	}
	return rows
}

func (r *rssRunRig) failedResults(run *models.CrossSeedRun) int {
	r.t.Helper()
	failed := 0
	for _, line := range runResultLines(r.t, r.service, run.ID) {
		if line.Class == runresult.ClassFailed || line.Class == runresult.ClassStranded {
			failed++
		}
	}
	return failed
}

func TestRSSRunWritesAResultReasonForEachFeedItem(t *testing.T) {
	const (
		unmatched = "Lantern.Coast.S02E04.1080p.WEB-DL.H.264-NOVA"
		matched   = "Amber.Lantern.S01E05.1080p.WEB-DL.H.265-KIRI"
	)
	local := qbt.Torrent{Hash: fakeHash("local"), Name: "Amber.Lantern.S01E05.1080p.WEB-DL.H.264-KIRI", TotalSize: 1_000_000, Progress: 1}

	tests := []struct {
		name       string
		items      []string
		download   int
		dryRun     bool
		want       []rssRunRow
		wantFailed int
	}{
		{
			name:     "a Feed item with no match is skipped with the reason no match",
			items:    []string{unmatched},
			download: http.StatusOK,
			want:     []rssRunRow{{Title: unmatched, Class: "skipped", Reason: "no_match"}},
		},
		{
			name:       "a failed torrent download writes a failed result",
			items:      []string{matched},
			download:   http.StatusInternalServerError,
			want:       []rssRunRow{{Title: matched, Class: "failed", Reason: "download_failed"}},
			wantFailed: 1,
		},
		{
			name:     "a dry run writes would add",
			items:    []string{matched},
			download: http.StatusOK,
			dryRun:   true,
			want:     []rssRunRow{{Title: matched, Class: "skipped", Reason: "would_add"}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rig := newRSSRunRig(t, tt.items, tt.download, local)
			rig.service.injection = newInjectionStandIn(func(context.Context, *CrossSeedRequest) (*CrossSeedResponse, error) {
				t.Fatal("the run sends no cross-seed request")
				return nil, nil
			})

			run := rig.run(AutomationRunOptions{DryRun: tt.dryRun})

			require.Equal(t, tt.want, rig.rows(run))
			require.Equal(t, tt.dryRun, run.DryRun)
			require.Equal(t, tt.wantFailed, run.CandidatesFailed)
			require.Equal(t, run.CandidatesFailed, rig.failedResults(run))
			if tt.download == http.StatusInternalServerError {
				host := strings.TrimPrefix(rig.feed.URL, "http://")
				wantMessage := "torrent download failed after 4 attempts: HTTP 500 from " + host
				detail := runResultLines(t, rig.service, run.ID)[0].Detail
				require.Equal(t, wantMessage, detail)
				require.Equal(t, 1, strings.Count(strings.ToLower(detail), "torrent download"))

				var stored string
				require.NoError(t, rig.db.QueryRowContext(t.Context(), `
					SELECT release_title || '|' || indexer_name || '|' || torrent_name || '|' || detail
					FROM run_results WHERE run_kind = 'rss' AND run_id = ?`, run.ID).Scan(&stored))
				require.Contains(t, stored, wantMessage)
				for _, leaked := range []string{"?", "/dl/", "secret-path", "item.torrent", "apikey", "fake-prowlarr-apikey", "fake-jackett-apikey", "fake-tracker-passkey", "opaque-secret"} {
					require.NotContains(t, stored, leaked)
				}
			}
		})
	}
}

func TestRSSRunCountsEachFailedInstanceResult(t *testing.T) {
	const matched = "Amber.Lantern.S01E05.1080p.WEB-DL.H.265-KIRI"
	local := qbt.Torrent{Hash: fakeHash("local"), Name: "Amber.Lantern.S01E05.1080p.WEB-DL.H.264-KIRI", TotalSize: 1_000_000, Progress: 1}
	rig := newRSSRunRig(t, []string{matched}, http.StatusOK, local)
	rig.service.injection = newInjectionStandIn(func(context.Context, *CrossSeedRequest) (*CrossSeedResponse, error) {
		return &CrossSeedResponse{Results: []InstanceCrossSeedResult{
			{InstanceID: 1, InstanceName: "one", Success: true, Status: runresult.Added},
			{InstanceID: 2, InstanceName: "two", Status: runresult.HardlinkError, Message: "link failed"},
			{InstanceID: 3, InstanceName: "three", Status: runresult.AlignmentFailed},
		}}, nil
	})

	run := rig.run(AutomationRunOptions{})

	require.Equal(t, []rssRunRow{
		{Title: matched, Class: "failed", Reason: "hardlink_error"},
		{Title: matched, Class: "stranded", Reason: "alignment_failed"},
		{Title: matched, Class: "added", Reason: "added"},
	}, rig.rows(run))
	require.Equal(t, 2, run.CandidatesFailed)
	require.Equal(t, run.CandidatesFailed, rig.failedResults(run))
}

func TestRSSRunCanceledDuringADownloadWritesCanceled(t *testing.T) {
	const matched = "Amber.Lantern.S01E05.1080p.WEB-DL.H.265-KIRI"
	local := qbt.Torrent{Hash: fakeHash("local"), Name: "Amber.Lantern.S01E05.1080p.WEB-DL.H.264-KIRI", TotalSize: 1_000_000, Progress: 1}
	rig := newRSSRunRig(t, []string{matched}, 0, local)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go func() {
		select {
		case <-rig.downloading:
			cancel()
		case <-ctx.Done():
		}
	}()

	run := rig.runContext(ctx, AutomationRunOptions{})

	require.Equal(t, []rssRunRow{{Title: matched, Class: "failed", Reason: "canceled"}}, rig.rows(run))
	require.Equal(t, 1, run.CandidatesFailed)
}

func TestARunningRSSRunShowsItsCountsSoFar(t *testing.T) {
	const (
		unmatched = "Lantern.Coast.S02E04.1080p.WEB-DL.H.264-NOVA"
		matched   = "Amber.Lantern.S01E05.1080p.WEB-DL.H.265-KIRI"
	)
	local := qbt.Torrent{Hash: fakeHash("local"), Name: "Amber.Lantern.S01E05.1080p.WEB-DL.H.264-KIRI", TotalSize: 1_000_000, Progress: 1}
	rig := newRSSRunRig(t, []string{unmatched, matched}, 0, local)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	running := rig.watchLive(ctx, cancel, rig.downloading, models.CrossSeedRunFilterAll, func(list *AutomationRunList) bool {
		return len(list.Runs) == 1 && list.Runs[0].TotalFeedItems == 2
	})

	rig.runContext(ctx, AutomationRunOptions{})

	var list *AutomationRunList
	select {
	case list = <-running:
	default:
		t.Fatal("the run published no live event with both items checked while it waited on the download")
	}
	require.Len(t, list.Runs, 1)
	require.Equal(t, models.CrossSeedRunStatusRunning, list.Runs[0].Status)
	require.Equal(t, 2, list.Runs[0].TotalFeedItems, "the checked count is saved with the results")
	require.Equal(t, models.CrossSeedRunFilterCounts{All: 1}, list.FilterCounts)
	require.Equal(t, runhistory.ClassCounts{Skipped: 1}, list.Runs[0].Counts)
}

func TestARunningRSSRunCountsAStrandedAddAsAFailure(t *testing.T) {
	local := []qbt.Torrent{
		{Hash: fakeHash("amber"), Name: "Amber.Lantern.S01E05.1080p.WEB-DL.H.264-KIRI", TotalSize: 1_000_000, Progress: 1},
		{Hash: fakeHash("cedar"), Name: "Cedar.Harbor.S01E01.1080p.WEB-DL.H.264-KIRI", TotalSize: 1_000_000, Progress: 1},
	}
	rig := newRSSRunRig(t, []string{"Amber.Lantern.S01E05.1080p.WEB-DL.H.265-KIRI", "Cedar.Harbor.S01E01.1080p.WEB-DL.H.265-KIRI"}, http.StatusOK, local...)
	var calls atomic.Int32
	waiting := make(chan struct{})
	rig.service.injection = newInjectionStandIn(func(ctx context.Context, _ *CrossSeedRequest) (*CrossSeedResponse, error) {
		if calls.Add(1) == 1 {
			return &CrossSeedResponse{Results: []InstanceCrossSeedResult{{InstanceID: rig.target, Status: runresult.AlignmentFailed}}}, nil
		}
		close(waiting)
		<-ctx.Done()
		return nil, ctx.Err()
	})
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	running := rig.watchLive(ctx, cancel, waiting, models.CrossSeedRunFilterFailed, func(list *AutomationRunList) bool {
		return len(list.Runs) == 1
	})

	rig.runContext(ctx, AutomationRunOptions{})

	var list *AutomationRunList
	select {
	case list = <-running:
	default:
		t.Fatal("the running run with a stranded add never showed in the Failed list")
	}
	require.Equal(t, models.CrossSeedRunStatusRunning, list.Runs[0].Status)
	require.Equal(t, runhistory.ClassCounts{Stranded: 1}, list.Runs[0].Counts)
	require.Equal(t, models.CrossSeedRunFilterCounts{All: 1, Failed: 1}, list.FilterCounts)
	require.Equal(t, 1, list.Summary.Failed7Days)
}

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

func TestRSSFirstRunReadsOneFeedPageAndALaterRunReadsMore(t *testing.T) {
	rig := newRSSRunRig(t, []string{"Lantern.Coast.S02E04.1080p.WEB-DL.H.264-NOVA"}, http.StatusInternalServerError)

	rig.run(AutomationRunOptions{})
	require.Equal(t, int32(1), rig.feedReads.Load(), "the first run reads only the first feed page")

	rig.feedRound.Add(1)
	rig.feedReads.Store(0)
	rig.run(AutomationRunOptions{})
	require.Equal(t, int32(2), rig.feedReads.Load(), "a later run with new feed items reads the next page too")
}

func TestRSSRunListWithNoRunsHasNoLastRun(t *testing.T) {
	rig := newRSSRunRig(t, nil, http.StatusInternalServerError)

	list, err := rig.service.ListAutomationRuns(t.Context(), models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	require.Empty(t, list.Runs)
	require.Nil(t, list.Summary.LastRun)
}
