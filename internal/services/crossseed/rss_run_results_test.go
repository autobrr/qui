// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/jackett"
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
		w.Header().Set("Content-Type", "application/rss+xml")
		_, _ = fmt.Fprint(w, `<rss version="2.0"><channel><title>Indexer</title>`)
		for i, title := range items {
			_, _ = fmt.Fprintf(w, `<item><title>%s</title><guid>guid-%d</guid><size>1000000</size>
				<enclosure url="%s/dl/secret-path/item.torrent?apikey=fake-prowlarr-apikey&amp;jackett_apikey=fake-jackett-apikey&amp;passkey=fake-tracker-passkey&amp;t=opaque-secret" length="1000000" type="application/x-bittorrent" /></item>`, title, i, feed.URL)
		}
		_, _ = fmt.Fprint(w, `</channel></rss>`)
	})

	files := make(map[string]qbt.TorrentFiles, len(local))
	for _, torrent := range local {
		files[torrent.Hash] = qbt.TorrentFiles{{Name: torrent.Name + ".mkv", Size: torrent.TotalSize}}
	}
	instance := &models.Instance{ID: instanceID, Name: "main", IsActive: true}
	service := testService(t, Parts{
		Instances:      &fakeInstanceStore{instances: map[int]*models.Instance{instanceID: instance}},
		Sync:           newFakeSyncManager(instance, local, files),
		CrossSeedStore: store,
		Settings:       store,
		Torznab: jackett.NewService(&gettableIndexerStore{indexers: []*models.TorznabIndexer{
			{ID: indexerID, Name: "Indexer", Enabled: true, BaseURL: feed.URL, Backend: models.TorznabBackendNative},
		}}, jackett.WithMinRequestInterval(time.Millisecond)),
	})
	return &rssRunRig{t: t, db: db, service: service, store: store, feed: feed, indexer: indexerID, target: instanceID, downloading: downloading}
}

func (r *rssRunRig) run(opts AutomationRunOptions) *models.CrossSeedRun {
	r.t.Helper()
	return r.runContext(r.t.Context(), opts)
}

func (r *rssRunRig) runContext(runCtx context.Context, opts AutomationRunOptions) *models.CrossSeedRun {
	r.t.Helper()
	ctx := r.t.Context()
	run, err := r.store.CreateRun(ctx, &models.CrossSeedRun{TriggeredBy: "test", Mode: models.CrossSeedRunModeManual, Status: models.CrossSeedRunStatusRunning, StartedAt: time.Now().UTC()})
	require.NoError(r.t, err)
	_, _ = r.service.executeAutomationRun(runCtx, run, &models.CrossSeedAutomationSettings{
		TargetInstanceIDs: []int{r.target},
		TargetIndexerIDs:  []int{r.indexer},
	}, opts)
	runs, err := r.service.ListAutomationRuns(ctx, 1, 0)
	require.NoError(r.t, err)
	require.Len(r.t, runs, 1)
	return runs[0]
}

type rssRunRow struct {
	Title   string
	Class   string
	Reason  string
	Success bool
}

func rssRunRows(run *models.CrossSeedRun) []rssRunRow {
	rows := make([]rssRunRow, 0, len(run.Results))
	for _, result := range run.Results {
		rows = append(rows, rssRunRow{Title: result.Title, Class: result.Class, Reason: result.Reason, Success: result.Success})
	}
	return rows
}

func failedRunResults(run *models.CrossSeedRun) int {
	failed := 0
	for _, result := range run.Results {
		if result.Class == string(runresult.ClassFailed) || result.Class == string(runresult.ClassStranded) {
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

			require.Equal(t, tt.want, rssRunRows(run))
			require.Equal(t, tt.wantFailed, run.CandidatesFailed)
			require.Equal(t, run.CandidatesFailed, failedRunResults(run))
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
		{Title: matched, Class: "added", Reason: "added", Success: true},
		{Title: matched, Class: "failed", Reason: "hardlink_error"},
		{Title: matched, Class: "stranded", Reason: "alignment_failed"},
	}, rssRunRows(run))
	require.Equal(t, 2, run.CandidatesFailed)
	require.Equal(t, run.CandidatesFailed, failedRunResults(run))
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

	require.Equal(t, []rssRunRow{{Title: matched, Class: "failed", Reason: "canceled"}}, rssRunRows(run))
	require.Equal(t, 1, run.CandidatesFailed)
}

func TestRSSRunDownloadFailureStripsURLAndKeyBeforeStorage(t *testing.T) {
	const matched = "Amber.Lantern.S01E05.1080p.WEB-DL.H.265-KIRI"
	local := qbt.Torrent{Hash: fakeHash("local"), Name: "Amber.Lantern.S01E05.1080p.WEB-DL.H.264-KIRI", TotalSize: 1_000_000, Progress: 1}
	rig := newRSSRunRig(t, []string{matched}, http.StatusInternalServerError, local)
	rig.service.injection = newInjectionStandIn(func(context.Context, *CrossSeedRequest) (*CrossSeedResponse, error) {
		t.Fatal("the run sends no cross-seed request")
		return nil, nil
	})

	run := rig.run(AutomationRunOptions{})

	require.Len(t, run.Results, 1)
	host := strings.TrimPrefix(rig.feed.URL, "http://")
	wantMessage := "torrent download failed after 4 attempts: HTTP 500 from " + host
	require.Equal(t, wantMessage, run.Results[0].Message)
	require.Equal(t, 1, strings.Count(strings.ToLower(run.Results[0].Message), "torrent download"))

	var storedJSON string
	require.NoError(t, rig.db.QueryRowContext(t.Context(), `SELECT results_json FROM cross_seed_runs WHERE id = ?`, run.ID).Scan(&storedJSON))
	require.Contains(t, storedJSON, wantMessage)
	for _, leaked := range []string{"?", "/dl/", "secret-path", "item.torrent", "apikey", "fake-prowlarr-apikey", "fake-jackett-apikey", "fake-tracker-passkey", "opaque-secret"} {
		require.NotContains(t, storedJSON, leaked)
		require.NotContains(t, run.Results[0].Message, leaked)
	}
}

func TestStoredRSSResultsReadAsResultReasons(t *testing.T) {
	ctx := t.Context()
	rig := newRSSRunRig(t, nil, http.StatusOK)
	run, err := rig.store.CreateRun(ctx, &models.CrossSeedRun{TriggeredBy: "test", Mode: models.CrossSeedRunModeAuto, Status: models.CrossSeedRunStatusSuccess, StartedAt: time.Now().UTC()})
	require.NoError(t, err)
	run.Results = []models.CrossSeedRunResult{
		{Status: "dry-run"},
		{Status: "skipped"},
		{Status: "no_result"},
		{Status: "a_status_from_a_newer_qui"},
		{Status: "another_status_from_a_newer_qui", Message: "its own detail"},
		{Status: "download_failed", Message: "torrent download failed after 4 attempts: torrent download from http://indexer.example.invalid:9696/dl/1.torrent?apikey=stored-fake-key&t=opaque returned status 500"},
	}
	_, err = rig.store.UpdateRun(ctx, run)
	require.NoError(t, err)

	runs, err := rig.service.ListAutomationRuns(ctx, 1, 0)
	require.NoError(t, err)

	got := make([][4]string, 0, len(runs[0].Results))
	for _, result := range runs[0].Results {
		got = append(got, [4]string{result.Status, result.Class, result.Reason, result.Message})
	}
	require.Equal(t, [][4]string{
		{"dry-run", "skipped", "would_add", ""},
		{"skipped", "skipped", "season_pack_cooldown", ""},
		{"no_result", "skipped", "no_instance", ""},
		{"a_status_from_a_newer_qui", "failed", "unknown", "a_status_from_a_newer_qui"},
		{"another_status_from_a_newer_qui", "failed", "unknown", "its own detail"},
		{"download_failed", "failed", "download_failed", "torrent download failed after 4 attempts: torrent download from indexer.example.invalid:9696 returned status 500"},
	}, got)
}
