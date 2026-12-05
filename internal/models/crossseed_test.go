// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func setupCrossSeedTestDB(t *testing.T) *database.DB {
	t.Helper()

	return testdb.NewMigratedSQLite(t, "crossseed")
}

func ensureStringPoolValue(t *testing.T, db *database.DB, value string) int64 {
	t.Helper()

	ctx := context.Background()
	_, err := db.ExecContext(ctx, "INSERT INTO string_pool (value) VALUES (?) ON CONFLICT DO NOTHING", value)
	require.NoError(t, err)

	var id int64
	err = db.QueryRowContext(ctx, "SELECT id FROM string_pool WHERE value = ?", value).Scan(&id)
	require.NoError(t, err)

	return id
}

func insertTestTorznabIndexer(t *testing.T, db *database.DB, name, baseURL string) int {
	t.Helper()

	nameID := ensureStringPoolValue(t, db, name)
	baseURLID := ensureStringPoolValue(t, db, baseURL)

	ctx := context.Background()
	var indexerID int
	err := db.QueryRowContext(ctx, `
		INSERT INTO torznab_indexers (name_id, base_url_id, api_key_encrypted, backend)
		VALUES (?, ?, ?, ?)
		RETURNING id
	`, nameID, baseURLID, "encrypted-key", "jackett").Scan(&indexerID)
	require.NoError(t, err)

	return indexerID
}

func TestCrossSeedStore_SettingsRoundTrip(t *testing.T) {
	db := setupCrossSeedTestDB(t)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(t, err)

	ctx := context.Background()

	defaults, err := store.GetSettings(ctx)
	require.NoError(t, err)
	assert.False(t, defaults.Enabled)
	assert.Equal(t, 120, defaults.RunIntervalMinutes)
	assert.False(t, defaults.RescueTitleMismatches)
	assert.False(t, defaults.PooledPartialCompletionEnabled)

	updated, err := store.UpsertSettings(ctx, &models.CrossSeedAutomationSettings{
		Enabled:                        true,
		RunIntervalMinutes:             30,
		RSSAutomationTags:              []string{"cross-seed", "automation"},
		SeededSearchTags:               []string{"seeded"},
		CompletionSearchTags:           []string{"completion"},
		WebhookTags:                    []string{"webhook"},
		TargetInstanceIDs:              []int{1, 2},
		TargetIndexerIDs:               []int{11, 42},
		MaxResultsPerRun:               25,
		RescueTitleMismatches:          true,
		PooledPartialCompletionEnabled: true,
	})
	require.NoError(t, err)

	assert.True(t, updated.Enabled)
	assert.Equal(t, 30, updated.RunIntervalMinutes)
	assert.ElementsMatch(t, []string{"cross-seed", "automation"}, updated.RSSAutomationTags)
	assert.ElementsMatch(t, []string{"seeded"}, updated.SeededSearchTags)
	assert.ElementsMatch(t, []string{"completion"}, updated.CompletionSearchTags)
	assert.ElementsMatch(t, []string{"webhook"}, updated.WebhookTags)
	assert.ElementsMatch(t, []int{1, 2}, updated.TargetInstanceIDs)
	assert.ElementsMatch(t, []int{11, 42}, updated.TargetIndexerIDs)
	assert.Equal(t, 25, updated.MaxResultsPerRun)
	assert.True(t, updated.RescueTitleMismatches)
	assert.True(t, updated.PooledPartialCompletionEnabled)

	reloaded, err := store.GetSettings(ctx)
	require.NoError(t, err)
	assert.Equal(t, updated, reloaded)
}

func TestCrossSeedStore_RunLifecycle(t *testing.T) {
	db := setupCrossSeedTestDB(t)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(t, err)
	ctx := context.Background()

	now := time.Now().UTC()
	run, err := store.CreateRun(ctx, &models.CrossSeedRun{
		TriggeredBy: "test",
		Mode:        models.CrossSeedRunModeManual,
		Status:      models.CrossSeedRunStatusRunning,
		StartedAt:   now,
		DryRun:      true,
	})
	require.NoError(t, err)
	require.NotZero(t, run.ID)
	assert.True(t, run.DryRun)
	assert.True(t, run.ResultsKept, "a new run keeps its results in the run history")

	completed := now.Add(5 * time.Minute)
	run.Status = models.CrossSeedRunStatusSuccess
	run.CompletedAt = &completed
	run.TotalFeedItems = 5
	run.CandidatesFound = 3
	run.CrossSeedsAdded = 2

	updated, err := store.UpdateRun(ctx, run)
	require.NoError(t, err)
	assert.Equal(t, models.CrossSeedRunStatusSuccess, updated.Status)
	assert.Equal(t, 2, updated.CrossSeedsAdded)

	runs, err := store.ListRuns(ctx, models.CrossSeedRunFilterAll, 10, 0)
	require.NoError(t, err)
	require.Len(t, runs, 1)
	assert.Equal(t, updated.ID, runs[0].ID)
}

func TestCrossSeedStore_RunFilterCountsAndTotalsSQLite(t *testing.T) {
	checkRunFilterCountsAndTotals(t, testdb.NewMigratedSQLite(t, "run-filter-counts"))
}

func TestCrossSeedStore_RunFilterCountsAndTotalsPostgresIntegration(t *testing.T) {
	checkRunFilterCountsAndTotals(t, testdb.NewMigratedPostgres(t, "run_filter_counts"))
}

func checkRunFilterCountsAndTotals(t *testing.T, db *database.DB) {
	t.Helper()
	store, err := models.NewCrossSeedStore(db, make([]byte, 32))
	require.NoError(t, err)
	ctx := t.Context()

	now := time.Now().UTC()
	seed := []struct {
		startedAt time.Time
		status    models.CrossSeedRunStatus
		added     int
		failed    int
	}{
		{now.Add(-10 * 24 * time.Hour), models.CrossSeedRunStatusSuccess, 5, 0},
		{now.Add(-3 * time.Hour), models.CrossSeedRunStatusSuccess, 0, 0},
		{now.Add(-2 * time.Hour), models.CrossSeedRunStatusPartial, 2, 1},
		{now.Add(-time.Hour), models.CrossSeedRunStatusFailed, 0, 0},
	}
	ids := make([]int64, 0, len(seed))
	for _, row := range seed {
		run, err := store.CreateRun(ctx, &models.CrossSeedRun{TriggeredBy: "scheduler", Mode: models.CrossSeedRunModeAuto, Status: models.CrossSeedRunStatusRunning, StartedAt: row.startedAt})
		require.NoError(t, err)
		run.Status, run.CrossSeedsAdded, run.CandidatesFailed = row.status, row.added, row.failed
		_, err = store.UpdateRun(ctx, run)
		require.NoError(t, err)
		ids = append(ids, run.ID)
	}

	counts, err := store.CountRuns(ctx)
	require.NoError(t, err)
	assert.Equal(t, models.CrossSeedRunFilterCounts{All: 4, Added: 2, Failed: 2}, counts)

	listIDs := func(filter models.CrossSeedRunFilter) []int64 {
		runs, err := store.ListRuns(ctx, filter, 10, 0)
		require.NoError(t, err)
		out := make([]int64, 0, len(runs))
		for _, run := range runs {
			out = append(out, run.ID)
		}
		return out
	}
	assert.Equal(t, []int64{ids[3], ids[2], ids[1], ids[0]}, listIDs(models.CrossSeedRunFilterAll), "newest first")
	assert.Equal(t, []int64{ids[2], ids[0]}, listIDs(models.CrossSeedRunFilterAdded))
	assert.Equal(t, []int64{ids[3], ids[2]}, listIDs(models.CrossSeedRunFilterFailed), "a run that failed as a whole counts as failed")

	added, failed, err := store.RunTotalsSince(ctx, now.Add(-7*24*time.Hour))
	require.NoError(t, err)
	assert.Equal(t, 2, added, "the run from 10 days ago is outside the 7 days")
	assert.Equal(t, 1, failed)
}

func TestCrossSeedStore_SearchRunResultSerializationUsesStatus(t *testing.T) {
	db := setupCrossSeedTestDB(t)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(t, err)
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	ctx := context.Background()
	instance, err := instanceStore.Create(ctx, "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	now := time.Now().UTC()
	run, err := store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{
		InstanceID:      instance.ID,
		Status:          models.CrossSeedSearchRunStatusRunning,
		StartedAt:       now,
		Filters:         models.CrossSeedSearchFilters{},
		IndexerIDs:      []int{10},
		IntervalSeconds: 60,
		CooldownMinutes: 720,
	})
	require.NoError(t, err)

	run.Status = models.CrossSeedSearchRunStatusSuccess
	run.Processed = 1
	run.TorrentsWithCrossSeeds = 1
	run.CrossSeedsAdded = 1
	run.Results = []models.CrossSeedSearchResult{{
		TorrentHash:           "abc123",
		TorrentName:           "Source.Release",
		IndexerName:           "Indexer",
		ReleaseTitle:          "Target.Release",
		Status:                models.CrossSeedSearchResultStatusAdded,
		Message:               "added via Indexer",
		ProcessedAt:           now,
		CrossSeedInstanceID:   7,
		CrossSeedInstanceName: "Seeds",
	}}

	require.NoError(t, store.UpdateSearchRun(ctx, run))
	updated, err := store.GetSearchRun(ctx, run.ID)
	require.NoError(t, err)
	require.Len(t, updated.Results, 1)
	assert.Equal(t, models.CrossSeedSearchResultStatusAdded, updated.Results[0].Status)
	assert.Equal(t, 7, updated.Results[0].CrossSeedInstanceID)
	assert.Equal(t, "Seeds", updated.Results[0].CrossSeedInstanceName)

	data, err := json.Marshal(updated.Results[0])
	require.NoError(t, err)
	assert.Contains(t, string(data), `"status":"added"`)
	assert.NotContains(t, string(data), `"added":`)

	var resultsJSON string
	err = db.QueryRowContext(ctx, "SELECT results_json FROM cross_seed_search_runs WHERE id = ?", run.ID).Scan(&resultsJSON)
	require.NoError(t, err)
	assert.Contains(t, resultsJSON, `"status":"added"`)
	assert.NotContains(t, resultsJSON, `"added":`)
}

func TestCrossSeedStore_SearchRunResultDecodeLegacyAdded(t *testing.T) {
	db := setupCrossSeedTestDB(t)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(t, err)
	instanceStore, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	ctx := context.Background()
	instance, err := instanceStore.Create(ctx, "Test", "http://localhost:8080", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)

	now := time.Now().UTC()
	run, err := store.CreateSearchRun(ctx, &models.CrossSeedSearchRun{
		InstanceID:      instance.ID,
		Status:          models.CrossSeedSearchRunStatusRunning,
		StartedAt:       now,
		Filters:         models.CrossSeedSearchFilters{},
		IndexerIDs:      []int{10},
		IntervalSeconds: 60,
		CooldownMinutes: 720,
	})
	require.NoError(t, err)

	type LegacyResult struct {
		TorrentHash  string    `json:"torrentHash"`
		TorrentName  string    `json:"torrentName"`
		IndexerName  string    `json:"indexerName"`
		ReleaseTitle string    `json:"releaseTitle"`
		Added        bool      `json:"added"`
		Message      string    `json:"message"`
		ProcessedAt  time.Time `json:"processedAt"`
	}

	legacyResults, err := json.Marshal([]LegacyResult{
		{
			TorrentHash:  "added-hash",
			TorrentName:  "Added.Source",
			IndexerName:  "Indexer",
			ReleaseTitle: "Added.Target",
			Added:        true,
			Message:      "added via Indexer",
			ProcessedAt:  now,
		},
		{
			TorrentHash:  "skipped-hash",
			TorrentName:  "Skipped.Source",
			IndexerName:  "",
			ReleaseTitle: "",
			Added:        false,
			Message:      "no matches returned",
			ProcessedAt:  now,
		},
		{
			TorrentHash:  "failed-hash",
			TorrentName:  "Failed.Source",
			IndexerName:  "Indexer",
			ReleaseTitle: "Failed.Target",
			Added:        false,
			Message:      "cross-seed failed: bad torrent data",
			ProcessedAt:  now,
		},
	})
	require.NoError(t, err)

	_, err = db.ExecContext(ctx, `
		UPDATE cross_seed_search_runs
		SET status = ?, completed_at = ?, processed = ?, torrents_with_cross_seeds = ?, torrents_skipped = ?, torrents_failed = ?, results_json = ?
		WHERE id = ?
	`, models.CrossSeedSearchRunStatusSuccess, now, 3, 1, 1, 1, string(legacyResults), run.ID)
	require.NoError(t, err)

	runs, err := store.ListSearchRuns(ctx, instance.ID, 10, 0)
	require.NoError(t, err)
	require.Len(t, runs, 1)
	require.Len(t, runs[0].Results, 3)
	assert.Equal(t, models.CrossSeedSearchResultStatusAdded, runs[0].Results[0].Status)
	assert.Equal(t, models.CrossSeedSearchResultStatusSkipped, runs[0].Results[1].Status)
	assert.Equal(t, models.CrossSeedSearchResultStatusFailed, runs[0].Results[2].Status)
}

func TestCrossSeedStore_FeedItems(t *testing.T) {
	db := setupCrossSeedTestDB(t)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(t, err)
	ctx := context.Background()

	guid := "test-guid"
	indexerID := insertTestTorznabIndexer(t, db, "Test Indexer", "https://example.com")

	processed, status, err := store.HasProcessedFeedItem(ctx, guid, indexerID)
	require.NoError(t, err)
	assert.False(t, processed)
	assert.Equal(t, models.CrossSeedFeedItemStatusPending, status)

	item := &models.CrossSeedFeedItem{
		GUID:        guid,
		IndexerID:   indexerID,
		Title:       "Example",
		LastStatus:  models.CrossSeedFeedItemStatusProcessed,
		InfoHash:    nil,
		FirstSeenAt: time.Now().Add(-48 * time.Hour),
		LastSeenAt:  time.Now().Add(-48 * time.Hour),
	}

	require.NoError(t, store.MarkFeedItem(ctx, item))

	processed, status, err = store.HasProcessedFeedItem(ctx, guid, indexerID)
	require.NoError(t, err)
	assert.True(t, processed)
	assert.Equal(t, models.CrossSeedFeedItemStatusProcessed, status)

	cutoff := time.Now()
	removed, err := store.PruneFeedItems(ctx, cutoff)
	require.NoError(t, err)
	assert.Equal(t, int64(1), removed)
}

func TestCrossSeedStore_MarkFeedItemTruncatesLastSeenToDayPrecision(t *testing.T) {
	db := setupCrossSeedTestDB(t)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(t, err)
	ctx := context.Background()

	indexerID := insertTestTorznabIndexer(t, db, "Test Indexer", "https://example.com")
	guid := "truncation-guid"

	readLastSeen := func() time.Time {
		var ts time.Time
		err := db.QueryRowContext(ctx, "SELECT last_seen_at FROM cross_seed_feed_items WHERE guid = ? AND indexer_id = ?", guid, indexerID).Scan(&ts)
		require.NoError(t, err)
		return ts
	}

	base := time.Date(2026, 8, 27, 3, 15, 0, 0, time.UTC)
	require.NoError(t, store.MarkFeedItem(ctx, &models.CrossSeedFeedItem{
		GUID:       guid,
		IndexerID:  indexerID,
		Title:      "Example",
		LastStatus: models.CrossSeedFeedItemStatusPending,
		LastSeenAt: base,
	}))

	first := readLastSeen()
	assert.True(t, first.Equal(base.Truncate(24*time.Hour)), "expected last_seen_at truncated to day precision, got %v", first)

	require.NoError(t, store.MarkFeedItem(ctx, &models.CrossSeedFeedItem{
		GUID:       guid,
		IndexerID:  indexerID,
		Title:      "Example",
		LastStatus: models.CrossSeedFeedItemStatusPending,
		LastSeenAt: base.Add(6 * time.Hour),
	}))

	second := readLastSeen()
	assert.True(t, second.Equal(first), "expected same-day poll to leave last_seen_at unchanged, got %v vs %v", second, first)

	require.NoError(t, store.MarkFeedItem(ctx, &models.CrossSeedFeedItem{
		GUID:       guid,
		IndexerID:  indexerID,
		Title:      "Example",
		LastStatus: models.CrossSeedFeedItemStatusPending,
		LastSeenAt: base.Add(24 * time.Hour),
	}))

	third := readLastSeen()
	assert.True(t, third.After(second), "expected next-day poll to advance last_seen_at, got %v vs %v", third, second)
}

func TestCrossSeedStore_TouchFeedItemSQLite(t *testing.T) {
	runTouchFeedItemTests(t, testdb.NewMigratedSQLite)
}

func TestCrossSeedStore_TouchFeedItemPostgresIntegration(t *testing.T) {
	runTouchFeedItemTests(t, testdb.NewMigratedPostgres)
}

func runTouchFeedItemTests(t *testing.T, newDB func(testing.TB, string) *database.DB) {
	t.Helper()

	base := time.Date(2026, 8, 27, 3, 15, 0, 0, time.UTC)
	day := base.Truncate(24 * time.Hour)

	tests := []struct {
		name         string
		storedSeen   time.Time
		legacy       bool
		touchAt      time.Time
		wantSeen     time.Time
		wantRewrites bool
	}{
		{name: "same day leaves the row untouched", storedSeen: base, touchAt: base.Add(6 * time.Hour), wantSeen: day},
		{name: "next day advances last_seen_at", storedSeen: base, touchAt: base.Add(24 * time.Hour), wantSeen: day.Add(24 * time.Hour), wantRewrites: true},
		{name: "earlier day never moves last_seen_at back", storedSeen: base, touchAt: base.Add(-24 * time.Hour), wantSeen: day},
		{name: "legacy timestamp from earlier today is left alone", storedSeen: base, legacy: true, touchAt: base.Add(6 * time.Hour), wantSeen: base},
		{name: "legacy timestamp from yesterday is refreshed", storedSeen: base.Add(-24 * time.Hour), legacy: true, touchAt: base, wantSeen: day, wantRewrites: true},
		{name: "item seen 31 days ago is refreshed past the prune cutoff", storedSeen: base.Add(-31 * 24 * time.Hour), touchAt: base, wantSeen: day, wantRewrites: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			db := newDB(t, "touch-feed-item")
			store, err := models.NewCrossSeedStore(db, make([]byte, 32))
			require.NoError(t, err)
			ctx := t.Context()
			postgres := db.Dialect() == string(database.DialectPostgres)

			indexerID := insertTestTorznabIndexer(t, db, "Test Indexer", "https://example.com")
			guid := "touch-guid"
			require.NoError(t, store.MarkFeedItem(ctx, &models.CrossSeedFeedItem{
				GUID:       guid,
				IndexerID:  indexerID,
				Title:      "Example",
				LastStatus: models.CrossSeedFeedItemStatusProcessed,
				LastSeenAt: tt.storedSeen,
			}))
			if tt.legacy {
				_, err := db.ExecContext(ctx, "UPDATE cross_seed_feed_items SET last_seen_at = ? WHERE guid = ?", tt.storedSeen, guid)
				require.NoError(t, err)
			}

			if !postgres {
				for _, stmt := range []string{
					"CREATE TABLE touch_writes (n INTEGER NOT NULL)",
					"INSERT INTO touch_writes VALUES (0)",
					"CREATE TRIGGER touch_writes_count AFTER UPDATE ON cross_seed_feed_items BEGIN UPDATE touch_writes SET n = n + 1; END",
				} {
					_, err := db.ExecContext(ctx, stmt)
					require.NoError(t, err)
				}
			}
			rowVersion := func() string {
				var version string
				query := "SELECT n FROM touch_writes"
				if postgres {
					query = "SELECT xmin::text FROM cross_seed_feed_items"
				}
				require.NoError(t, db.QueryRowContext(ctx, query).Scan(&version))
				return version
			}
			versionBefore := rowVersion()

			require.NoError(t, store.TouchFeedItem(ctx, guid, indexerID, tt.touchAt))

			var seen time.Time
			require.NoError(t, db.QueryRowContext(ctx, "SELECT last_seen_at FROM cross_seed_feed_items WHERE guid = ?", guid).Scan(&seen))
			assert.True(t, seen.Equal(tt.wantSeen), "last_seen_at = %v, want %v", seen, tt.wantSeen)
			assert.Equal(t, tt.wantRewrites, rowVersion() != versionBefore, "row rewritten")

			cutoff := tt.touchAt.UTC().Truncate(24 * time.Hour).Add(-30 * 24 * time.Hour)
			removed, err := store.PruneFeedItems(ctx, cutoff)
			require.NoError(t, err)
			assert.Zero(t, removed, "prune removed an item that is still in the feed")
		})
	}
}

func TestCrossSeedStore_SettingsDropsLegacySingleCategoryRules(t *testing.T) {
	db := setupCrossSeedTestDB(t)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i)
	}
	store, err := models.NewCrossSeedStore(db, key)
	require.NoError(t, err)

	ctx := context.Background()
	settings, err := store.GetSettings(ctx)
	require.NoError(t, err)
	settings.CategoryMappingRules = []models.CategoryMappingRule{{Categories: []string{"ebooks"}, ContentType: "book"}}
	_, err = store.UpsertSettings(ctx, settings)
	require.NoError(t, err)

	_, err = db.ExecContext(ctx,
		`UPDATE cross_seed_settings SET category_mapping_rules = ?`,
		`[{"category":"ebooks","contentType":"book"},{"categories":["films"],"contentType":"movie"}]`)
	require.NoError(t, err)

	reloaded, err := store.GetSettings(ctx)
	require.NoError(t, err)
	require.Equal(t, []models.CategoryMappingRule{{Categories: []string{"films"}, ContentType: "movie"}}, reloaded.CategoryMappingRules)

	encoded, err := json.Marshal(reloaded.CategoryMappingRules)
	require.NoError(t, err)
	require.NotContains(t, string(encoded), "null", "a nil category list would reach the client as null")
}
