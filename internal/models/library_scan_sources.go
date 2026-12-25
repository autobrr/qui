// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/autobrr/qui/internal/dbinterface"
)

type SearchSourceState string

const (
	SearchSourcePending     SearchSourceState = "pending"
	SearchSourceSearching   SearchSourceState = "searching"
	SearchSourceCompleted   SearchSourceState = "completed"
	SearchSourceNothingDue  SearchSourceState = "nothing_due"
	SearchSourceNoMatches   SearchSourceState = "no_matches"
	SearchSourceUnavailable SearchSourceState = "unavailable"
	SearchSourceInterrupted SearchSourceState = "interrupted"
	SearchSourceDisabled    SearchSourceState = "disabled"
	SearchSourceStopped     SearchSourceState = "stopped"
)

func (state SearchSourceState) Finished() bool {
	return state == SearchSourceCompleted || state == SearchSourceNothingDue || state == SearchSourceNoMatches
}

func (state SearchSourceState) Open() bool {
	return state == SearchSourcePending || state == SearchSourceSearching
}

type SearchRunSource struct {
	InstanceID             int                           `json:"instanceId"`
	InstanceName           string                        `json:"instanceName"`
	TotalTorrents          int                           `json:"totalTorrents"`
	Processed              int                           `json:"processed"`
	TorrentsWithCrossSeeds int                           `json:"torrentsWithCrossSeeds"`
	CrossSeedsAdded        int                           `json:"crossSeedsAdded"`
	TorrentsFailed         int                           `json:"torrentsFailed"`
	TorrentsSkipped        int                           `json:"torrentsSkipped"`
	WaitingTorrents        int                           `json:"waitingTorrents"`
	ReasonCounts           map[string]int                `json:"reasonCounts"`
	GazelleSummary         []CrossSeedGazelleSiteSummary `json:"gazelleSummary,omitempty"`

	State                   SearchSourceState `json:"state"`
	CrossSeedInstanceID     int               `json:"crossSeedInstanceId,omitzero"`
	CrossSeedInstanceName   string            `json:"crossSeedInstanceName,omitempty"`
	UnavailableInstanceID   int               `json:"unavailableInstanceId,omitzero"`
	UnavailableInstanceName string            `json:"unavailableInstanceName,omitempty"`
	UnavailableCause        string            `json:"unavailableCause,omitempty"`
}

type SearchRunScope struct {
	InstanceID int
	Combined   bool
}

type searchRunRows struct {
	from      string
	args      []any
	added     string
	failed    string
	hasFailed string
}

func (scope SearchRunScope) rows() searchRunRows {
	rows := searchRunRows{
		from:      `FROM cross_seed_search_runs r WHERE r.instance_id = ?`,
		args:      []any{scope.InstanceID},
		added:     `r.cross_seeds_added`,
		failed:    `r.results_failed`,
		hasFailed: `(r.results_failed > 0 OR r.status = 'failed')`,
	}
	if !scope.Combined {
		return rows
	}
	if scope.InstanceID == 0 {
		rows.from, rows.args = `FROM cross_seed_search_runs r WHERE 1 = 1`, nil
		rows.failed = combinedFailed(``)
		rows.hasFailed = `(` + rows.failed + ` > 0 OR r.status IN ('failed', 'partial'))`
		return rows
	}
	rows.from = `
		FROM cross_seed_search_runs r
		LEFT JOIN cross_seed_search_run_sources source ON source.run_id = r.id AND source.instance_id = ?
		WHERE (r.instance_id = ? OR source.run_id IS NOT NULL)`
	rows.args = []any{scope.InstanceID, scope.InstanceID}
	rows.added = `COALESCE(source.cross_seeds_added, r.cross_seeds_added)`
	rows.failed = combinedFailed(` AND counts.instance_id = source.instance_id`)
	rows.hasFailed = `(` + rows.failed + ` > 0
		OR (r.status = 'failed' AND source.run_id IS NULL)
		OR (r.status IN ('failed', 'partial') AND source.state IN ('unavailable', 'interrupted', 'stopped')))`
	return rows
}

func combinedFailed(only string) string {
	return `CASE WHEN r.instance_id IS NOT NULL THEN r.results_failed ELSE (
		SELECT COALESCE(SUM(counts.result_count), 0) FROM cross_seed_search_run_source_counts counts
		WHERE counts.run_id = r.id AND counts.result_class IN ('failed', 'stranded')` + only + `) END`
}

func (rows *searchRunRows) matching(filter CrossSeedRunFilter) string {
	switch filter {
	case CrossSeedRunFilterAdded:
		return rows.added + ` > 0`
	case CrossSeedRunFilterFailed:
		return rows.hasFailed
	case CrossSeedRunFilterAll:
	}
	return `1 = 1`
}

type searchRunDB interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func (s *CrossSeedStore) inSearchRunTx(ctx context.Context, save func(tx searchRunDB) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin search run: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if err := save(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit search run: %w", err)
	}
	return nil
}

func (s *CrossSeedStore) saveSearchRun(ctx context.Context, run *CrossSeedSearchRun, update func(context.Context, searchRunDB, *CrossSeedSearchRun) error) error {
	if run == nil || len(run.Sources) == 0 {
		return update(ctx, s.db, run)
	}
	return s.inSearchRunTx(ctx, func(tx searchRunDB) error {
		return saveCombinedRun(ctx, tx, run, update)
	})
}

func saveCombinedRun(ctx context.Context, tx searchRunDB, run *CrossSeedSearchRun, update func(context.Context, searchRunDB, *CrossSeedSearchRun) error) error {
	if err := update(ctx, tx, run); err != nil {
		return err
	}
	return saveSearchRunSources(ctx, tx, run.ID, run.Sources)
}

func (s *CrossSeedStore) SaveCombinedRun(ctx context.Context, tx dbinterface.TxQuerier, run *CrossSeedSearchRun) error {
	if run.CompletedAt != nil {
		return saveCombinedRun(ctx, tx, run, updateSearchRun)
	}
	return saveCombinedRun(ctx, tx, run, updateSearchRunProgress)
}

func nullableID(id int) sql.NullInt64 {
	return sql.NullInt64{Int64: int64(id), Valid: id != 0}
}

const searchRunSourceColumns = 17

func saveSearchRunSources(ctx context.Context, db searchRunDB, runID int64, sources []SearchRunSource) error {
	if len(sources) == 0 {
		return nil
	}
	args := make([]any, 0, len(sources)*searchRunSourceColumns)
	for i := range sources {
		source := &sources[i]
		gazelle, err := encodeGazelleSummary(source.GazelleSummary)
		if err != nil {
			return fmt.Errorf("encode RED/OPS summary: %w", err)
		}
		args = append(args, runID, source.InstanceID, source.InstanceName, source.State,
			source.TotalTorrents, source.Processed, source.TorrentsWithCrossSeeds, source.CrossSeedsAdded,
			source.TorrentsFailed, source.TorrentsSkipped, source.WaitingTorrents, gazelle,
			nullableID(source.CrossSeedInstanceID), source.CrossSeedInstanceName,
			nullableID(source.UnavailableInstanceID), source.UnavailableInstanceName, source.UnavailableCause)
	}
	query := dbinterface.BuildQueryWithPlaceholders(`
		INSERT INTO cross_seed_search_run_sources (
			run_id, instance_id, instance_name, state,
			total_torrents, processed, torrents_with_cross_seeds, cross_seeds_added,
			torrents_failed, torrents_skipped, waiting_torrents, gazelle_summary_json,
			crossseed_instance_id, crossseed_instance_name,
			unavailable_instance_id, unavailable_instance_name, unavailable_cause
		) VALUES %s
		ON CONFLICT (run_id, instance_id) DO UPDATE SET
			state = excluded.state,
			total_torrents = excluded.total_torrents,
			processed = excluded.processed,
			torrents_with_cross_seeds = excluded.torrents_with_cross_seeds,
			cross_seeds_added = excluded.cross_seeds_added,
			torrents_failed = excluded.torrents_failed,
			torrents_skipped = excluded.torrents_skipped,
			waiting_torrents = excluded.waiting_torrents,
			gazelle_summary_json = excluded.gazelle_summary_json,
			crossseed_instance_id = excluded.crossseed_instance_id,
			crossseed_instance_name = excluded.crossseed_instance_name,
			unavailable_instance_id = excluded.unavailable_instance_id,
			unavailable_instance_name = excluded.unavailable_instance_name,
			unavailable_cause = excluded.unavailable_cause`, searchRunSourceColumns, len(sources))
	if _, err := db.ExecContext(ctx, query, args...); err != nil {
		return fmt.Errorf("save search run sources: %w", err)
	}
	return nil
}

func loadSearchRunSources(ctx context.Context, db searchRunDB, runs ...*CrossSeedSearchRun) error {
	combined := make(map[int64]*CrossSeedSearchRun)
	var ids []any
	for _, run := range runs {
		if run.InstanceID == 0 {
			combined[run.ID] = run
			ids = append(ids, run.ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := db.QueryContext(ctx, `
		SELECT run_id, instance_id, instance_name, state,
		       total_torrents, processed, torrents_with_cross_seeds, cross_seeds_added,
		       torrents_failed, torrents_skipped, waiting_torrents, gazelle_summary_json,
		       crossseed_instance_id, crossseed_instance_name,
		       unavailable_instance_id, unavailable_instance_name, unavailable_cause
		FROM cross_seed_search_run_sources
		WHERE run_id IN (?`+strings.Repeat(`, ?`, len(ids)-1)+`)
		ORDER BY run_id, instance_id`, ids...)
	if err != nil {
		return fmt.Errorf("query search run sources: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var (
			runID                    int64
			source                   = SearchRunSource{ReasonCounts: map[string]int{}}
			gazelle                  sql.NullString
			crossSeedID, unavailable sql.NullInt64
		)
		if err := rows.Scan(&runID, &source.InstanceID, &source.InstanceName, &source.State,
			&source.TotalTorrents, &source.Processed, &source.TorrentsWithCrossSeeds, &source.CrossSeedsAdded,
			&source.TorrentsFailed, &source.TorrentsSkipped, &source.WaitingTorrents, &gazelle,
			&crossSeedID, &source.CrossSeedInstanceName,
			&unavailable, &source.UnavailableInstanceName, &source.UnavailableCause); err != nil {
			return fmt.Errorf("scan search run source: %w", err)
		}
		source.CrossSeedInstanceID, source.UnavailableInstanceID = int(crossSeedID.Int64), int(unavailable.Int64)
		if source.GazelleSummary, err = decodeGazelleSummary(gazelle); err != nil {
			return err
		}
		combined[runID].Sources = append(combined[runID].Sources, source)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate search run sources: %w", err)
	}
	return nil
}

func (s *CrossSeedStore) MarkInterruptedSearchRuns(ctx context.Context, completedAt time.Time, message string) (int64, error) {
	const stopSources = `
		UPDATE cross_seed_search_run_sources
		SET state = 'stopped'
		WHERE state IN ('pending', 'searching')
		  AND run_id IN (SELECT id FROM cross_seed_search_runs WHERE status = 'running')
	`
	const endRuns = `
		UPDATE cross_seed_search_runs
		SET status = CASE WHEN EXISTS (
		        SELECT 1 FROM cross_seed_search_run_sources source
		        WHERE source.run_id = cross_seed_search_runs.id AND source.state IN ('completed', 'nothing_due', 'no_matches')
		    ) THEN 'partial' ELSE 'failed' END,
		    completed_at = ?, error_message = ?
		WHERE status = 'running'
	`

	var ended int64
	err := s.inSearchRunTx(ctx, func(tx searchRunDB) error {
		if _, err := tx.ExecContext(ctx, stopSources); err != nil {
			return fmt.Errorf("stop sources of interrupted search runs: %w", err)
		}
		result, err := tx.ExecContext(ctx, endRuns, completedAt, message)
		if err != nil {
			return fmt.Errorf("mark interrupted search runs: %w", err)
		}
		if ended, err = result.RowsAffected(); err != nil {
			return fmt.Errorf("get rows affected: %w", err)
		}
		return nil
	})
	return ended, err
}
