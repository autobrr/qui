// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runresultstore

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/autobrr/qui/internal/dbinterface"
)

type Kind string

const (
	KindRSS     Kind = "rss"
	KindLibrary Kind = "library"
)

type runTable struct {
	name string
	refs string
}

var runTables = map[Kind]runTable{
	KindRSS: {name: "cross_seed_runs", refs: `SELECT id, 1, started_at FROM cross_seed_runs`},
	KindLibrary: {name: "cross_seed_search_runs", refs: `
		SELECT run.id, COALESCE(instance.id, 0), run.started_at
		FROM cross_seed_search_runs run
		LEFT JOIN cross_seed_search_run_sources source ON source.run_id = run.id
		LEFT JOIN instances instance ON instance.id = COALESCE(run.instance_id, source.instance_id)`},
}

func tableOf(kind Kind) (runTable, error) {
	table, ok := runTables[kind]
	if !ok {
		return runTable{}, fmt.Errorf("unknown run kind %q", kind)
	}
	return table, nil
}

type Row struct {
	Seq                   int64
	Class                 string
	Reason                string
	ReleaseTitle          string
	IndexerName           string
	TorrentHash           string
	TorrentName           string
	InstanceID            int
	InstanceName          string
	CrossSeedInstanceID   int
	CrossSeedInstanceName string
	Detail                string
	CreatedAt             time.Time
	RecheckResult
}

type RecheckResult struct {
	Recheck          string
	MissingBytes     int64
	RecoveryEstimate string
}

type ReasonCount struct {
	SourceID int
	Reason   string
	Class    string
	Count    int
}

type RunCounts struct {
	Reasons  []ReasonCount
	Rechecks map[string]int
}

type RunRef struct {
	ID        int64
	Group     int64
	StartedAt time.Time
}

type Filter struct {
	Class     string
	Reason    string
	Query     string
	NamesOnly bool
	SourceID  int
	AfterSeq  int64
	UpToSeq   int64
}

type Store struct {
	db dbinterface.Querier
}

func New(db dbinterface.Querier) *Store {
	return &Store{db: db}
}

const appendChunk = 200

const rowColumns = 18

func (s *Store) Append(ctx context.Context, kind Kind, runID int64, rows []Row) error {
	if len(rows) == 0 {
		return nil
	}
	if _, err := tableOf(kind); err != nil {
		return err
	}
	return s.inTx(ctx, func(tx dbinterface.TxQuerier) error {
		return appendRows(ctx, tx, kind, runID, rows, false)
	})
}

type Checkpoint func(ctx context.Context, tx dbinterface.TxQuerier) error

func (s *Store) AppendBySource(ctx context.Context, runID int64, rows []Row, checkpoint Checkpoint) error {
	return s.inTx(ctx, func(tx dbinterface.TxQuerier) error {
		if err := appendRows(ctx, tx, KindLibrary, runID, rows, true); err != nil {
			return err
		}
		return checkpoint(ctx, tx)
	})
}

func (s *Store) inTx(ctx context.Context, save func(tx dbinterface.TxQuerier) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin run results append: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if err := save(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit run results append: %w", err)
	}
	return nil
}

func appendRows(ctx context.Context, tx dbinterface.TxQuerier, kind Kind, runID int64, rows []Row, bySource bool) error {
	var counts, sourceCounts reasonTally
	for start := 0; start < len(rows); start += appendChunk {
		inserted, err := insertRows(ctx, tx, kind, runID, rows[start:min(start+appendChunk, len(rows))], bySource)
		if err != nil {
			return err
		}
		for _, count := range inserted {
			if bySource {
				sourceCounts.add(count)
			}
			count.SourceID = 0
			counts.add(count)
		}
	}
	if len(counts) == 0 {
		return nil
	}

	query := dbinterface.BuildQueryWithPlaceholders(`
		INSERT INTO run_result_counts (run_kind, run_id, reason, result_class, result_count)
		VALUES %s
		ON CONFLICT (run_kind, run_id, reason)
		DO UPDATE SET result_count = run_result_counts.result_count + excluded.result_count`, 5, len(counts))
	args := make([]any, 0, len(counts)*5)
	for _, count := range counts {
		args = append(args, string(kind), runID, count.Reason, count.Class, count.Count)
	}
	if _, err := tx.ExecContext(ctx, query, args...); err != nil {
		return fmt.Errorf("count run results: %w", err)
	}
	if bySource {
		return addSourceCounts(ctx, tx, runID, sourceCounts)
	}
	return nil
}

func insertRows(ctx context.Context, tx dbinterface.TxQuerier, kind Kind, runID int64, rows []Row, bySource bool) (reasonTally, error) {
	returning := "reason, result_class"
	if bySource {
		returning += ", COALESCE(instance_id, 0)"
	}
	query := dbinterface.BuildQueryWithPlaceholders(`
		INSERT INTO run_results (
			run_kind, run_id, seq, result_class, reason, release_title, indexer_name,
			torrent_hash, torrent_name, instance_id, instance_name,
			crossseed_instance_id, crossseed_instance_name, detail, created_at, recheck, missing_bytes, recovery_estimate
		) VALUES %s
		ON CONFLICT (run_kind, run_id, seq) DO NOTHING
		RETURNING `+returning, rowColumns, len(rows))
	args := make([]any, 0, len(rows)*rowColumns)
	for _, row := range rows {
		args = append(args, string(kind), runID, row.Seq, row.Class, row.Reason, row.ReleaseTitle, row.IndexerName,
			row.TorrentHash, row.TorrentName, nullInt(row.InstanceID), row.InstanceName,
			nullInt(row.CrossSeedInstanceID), row.CrossSeedInstanceName, row.Detail, row.CreatedAt.UTC(), row.Recheck, row.MissingBytes, row.RecoveryEstimate)
	}
	inserted, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("insert run results: %w", err)
	}
	defer inserted.Close()
	var counts reasonTally
	for inserted.Next() {
		var count ReasonCount
		into := []any{&count.Reason, &count.Class}
		if bySource {
			into = append(into, &count.SourceID)
		}
		if err := inserted.Scan(into...); err != nil {
			return nil, fmt.Errorf("scan inserted run result: %w", err)
		}
		count.Count = 1
		counts.add(count)
	}
	if err := inserted.Err(); err != nil {
		return nil, fmt.Errorf("insert run results: %w", err)
	}
	return counts, nil
}

type reasonTally []ReasonCount

func (t *reasonTally) add(one ReasonCount) {
	at := slices.IndexFunc(*t, func(count ReasonCount) bool { return count.SourceID == one.SourceID && count.Reason == one.Reason })
	if at < 0 {
		*t = append(*t, one)
		return
	}
	(*t)[at].Count += one.Count
}

func addSourceCounts(ctx context.Context, tx dbinterface.TxQuerier, runID int64, counts reasonTally) error {
	query := dbinterface.BuildQueryWithPlaceholders(`
		INSERT INTO cross_seed_search_run_source_counts (run_id, instance_id, reason, result_class, result_count)
		VALUES %s
		ON CONFLICT (run_id, instance_id, reason)
		DO UPDATE SET result_count = cross_seed_search_run_source_counts.result_count + excluded.result_count`, 5, len(counts))
	args := make([]any, 0, len(counts)*5)
	for _, count := range counts {
		args = append(args, runID, count.SourceID, count.Reason, count.Class, count.Count)
	}
	if _, err := tx.ExecContext(ctx, query, args...); err != nil {
		return fmt.Errorf("count run results by source: %w", err)
	}
	return nil
}

func nullInt(value int) sql.NullInt64 {
	return sql.NullInt64{Int64: int64(value), Valid: value != 0}
}

func (s *Store) Counts(ctx context.Context, kind Kind, runIDs []int64) (map[int64]RunCounts, error) {
	in, args := idList(kind, runIDs)
	bySource, err := s.counts(ctx, runIDs, `
		SELECT run_id, 0, reason, result_class, result_count, '' AS recheck
		FROM run_result_counts
		WHERE run_kind = ? AND run_id IN (`+in+`)
		UNION ALL
		SELECT run_id, 0, '', '', COUNT(*), recheck
		FROM run_results
		WHERE run_kind = ? AND run_id IN (`+in+`) AND recheck <> ''
		GROUP BY run_id, recheck`, slices.Concat(args, args))
	out := make(map[int64]RunCounts, len(bySource))
	for runID, sources := range bySource {
		out[runID] = sources[0]
	}
	return out, err
}

func (s *Store) CountsBySource(ctx context.Context, runIDs []int64) (map[int64]map[int]RunCounts, error) {
	in, args := idList(KindLibrary, runIDs)
	return s.counts(ctx, runIDs, `
		SELECT run_id, instance_id, reason, result_class, result_count, '' AS recheck
		FROM cross_seed_search_run_source_counts
		WHERE run_id IN (`+in+`)
		UNION ALL
		SELECT run_id, COALESCE(instance_id, 0), '', '', COUNT(*), recheck
		FROM run_results
		WHERE run_kind = ? AND run_id IN (`+in+`) AND recheck <> ''
		GROUP BY run_id, COALESCE(instance_id, 0), recheck`, slices.Concat(args[1:], args))
}

func (s *Store) counts(ctx context.Context, runIDs []int64, query string, args []any) (map[int64]map[int]RunCounts, error) {
	out := make(map[int64]map[int]RunCounts, len(runIDs))
	if len(runIDs) == 0 {
		return out, nil
	}
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("read run result counts: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var runID int64
		var count ReasonCount
		var recheck string
		if err := rows.Scan(&runID, &count.SourceID, &count.Reason, &count.Class, &count.Count, &recheck); err != nil {
			return nil, fmt.Errorf("scan run result count: %w", err)
		}
		if out[runID] == nil {
			out[runID] = make(map[int]RunCounts)
		}
		run := out[runID][count.SourceID]
		if recheck == "" {
			run.Reasons = append(run.Reasons, count)
		} else {
			if run.Rechecks == nil {
				run.Rechecks = make(map[string]int)
			}
			run.Rechecks[recheck] = count.Count
		}
		out[runID][count.SourceID] = run
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate run result counts: %w", err)
	}
	return out, nil
}

func (s *Store) ReasonCounts(ctx context.Context, kind Kind, runID int64, sourceID int) ([]ReasonCount, error) {
	if sourceID != 0 {
		return s.reasonCounts(ctx, `
			SELECT reason, result_class, result_count FROM cross_seed_search_run_source_counts
			WHERE run_id = ? AND instance_id = ?`, []any{runID, sourceID})
	}
	return s.reasonCounts(ctx, `
		SELECT reason, result_class, result_count FROM run_result_counts
		WHERE run_kind = ? AND run_id = ?`, []any{string(kind), runID})
}

func (s *Store) FinishRecheck(ctx context.Context, kind Kind, runID, seq int64, result RecheckResult) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE run_results SET recheck = ?, missing_bytes = ?, recovery_estimate = ?
		WHERE run_kind = ? AND run_id = ? AND seq = ? AND recheck = 'checking'`,
		result.Recheck, result.MissingBytes, result.RecoveryEstimate, string(kind), runID, seq)
	return err
}

func (s *Store) InterruptRechecks(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE run_results SET recheck = 'unavailable'
		WHERE recheck = 'checking' AND recheck <> ''`)
	return err
}

func (s *Store) MaxSeq(ctx context.Context, kind Kind, runID int64) (int64, error) {
	var seq sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT MAX(seq) FROM run_results WHERE run_kind = ? AND run_id = ?`, string(kind), runID).Scan(&seq)
	if err != nil {
		return 0, fmt.Errorf("read last run result: %w", err)
	}
	return seq.Int64, nil
}

func (s *Store) HasMatch(ctx context.Context, kind Kind, runID int64, filter Filter) (bool, error) {
	where, args := filterClause(kind, runID, filter)
	var found int
	err := s.db.QueryRowContext(ctx, `SELECT 1 FROM run_results WHERE `+where+` LIMIT 1`, args...).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("look up run results: %w", err)
	}
	return true, nil
}

func (s *Store) Count(ctx context.Context, kind Kind, runID int64, filter Filter) (int, error) {
	where, args := filterClause(kind, runID, filter)
	var total int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM run_results WHERE `+where, args...).Scan(&total); err != nil {
		return 0, fmt.Errorf("count run results: %w", err)
	}
	return total, nil
}

const orderRank = `
	CASE
		WHEN reason = 'would_add' THEN 0
		WHEN result_class = 'failed' THEN 1
		WHEN result_class = 'stranded' THEN 2
		WHEN result_class = 'added' THEN 3
		WHEN result_class = 'exists' THEN 4
		WHEN reason = 'no_match' THEN 6
		ELSE 5
	END`

func (s *Store) Page(ctx context.Context, kind Kind, runID int64, filter Filter, limit, offset int) ([]Row, error) {
	where, args := filterClause(kind, runID, filter)
	args = append(args, limit, offset)
	query := `
		SELECT seq, result_class, reason, release_title, indexer_name, torrent_hash, torrent_name,
		       instance_id, instance_name, crossseed_instance_id, crossseed_instance_name, detail, created_at, recheck, missing_bytes, recovery_estimate
		FROM run_results
		WHERE ` + where + `
		ORDER BY ` + orderRank + `, seq
		LIMIT ? OFFSET ?`
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("read run results: %w", err)
	}
	defer rows.Close()
	out := make([]Row, 0, limit)
	var instanceID, crossSeedInstanceID sql.NullInt64
	for rows.Next() {
		out = append(out, Row{})
		row := &out[len(out)-1]
		if err := rows.Scan(&row.Seq, &row.Class, &row.Reason, &row.ReleaseTitle, &row.IndexerName, &row.TorrentHash, &row.TorrentName,
			&instanceID, &row.InstanceName, &crossSeedInstanceID, &row.CrossSeedInstanceName, &row.Detail, &row.CreatedAt, &row.Recheck, &row.MissingBytes, &row.RecoveryEstimate); err != nil {
			return nil, fmt.Errorf("scan run result: %w", err)
		}
		row.InstanceID = int(instanceID.Int64)
		row.CrossSeedInstanceID = int(crossSeedInstanceID.Int64)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate run results: %w", err)
	}
	return out, nil
}

func filterClause(kind Kind, runID int64, filter Filter) (string, []any) {
	clauses := []string{"run_kind = ?", "run_id = ?"}
	args := []any{string(kind), runID}
	if filter.Class != "" {
		clauses = append(clauses, "result_class = ?")
		args = append(args, filter.Class)
	}
	if filter.Reason != "" {
		clauses = append(clauses, "reason = ?")
		args = append(args, filter.Reason)
	}
	if filter.SourceID != 0 {
		clauses = append(clauses, "instance_id = ?")
		args = append(args, filter.SourceID)
	}
	if filter.AfterSeq > 0 {
		clauses = append(clauses, "seq > ?")
		args = append(args, filter.AfterSeq)
	}
	if filter.UpToSeq > 0 {
		clauses = append(clauses, "seq <= ?")
		args = append(args, filter.UpToSeq)
	}
	words := strings.Fields(strings.ToLower(filter.Query))
	for _, word := range words[:min(len(words), maxSearchWords)] {
		pattern := "%" + escapeLike(word) + "%"
		if filter.NamesOnly {
			clauses = append(clauses, `(LOWER(release_title) LIKE ? ESCAPE '!' OR LOWER(torrent_name) LIKE ? ESCAPE '!')`)
			args = append(args, pattern, pattern)
			continue
		}
		clauses = append(clauses, `(LOWER(release_title) LIKE ? ESCAPE '!' OR LOWER(torrent_name) LIKE ? ESCAPE '!' OR LOWER(detail) LIKE ? ESCAPE '!')`)
		args = append(args, pattern, pattern, pattern)
	}
	return strings.Join(clauses, " AND "), args
}

const maxSearchWords = 10

func escapeLike(value string) string {
	return strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(value)
}

func placeholders(n int) string {
	return strings.TrimSuffix(strings.Repeat("?,", n), ",")
}

func (s *Store) Runs(ctx context.Context, kind Kind) ([]RunRef, error) {
	table, err := tableOf(kind)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, table.refs)
	if err != nil {
		return nil, fmt.Errorf("list %s runs: %w", kind, err)
	}
	defer rows.Close()
	var out []RunRef
	for rows.Next() {
		var ref RunRef
		if err := rows.Scan(&ref.ID, &ref.Group, &ref.StartedAt); err != nil {
			return nil, fmt.Errorf("scan %s run: %w", kind, err)
		}
		out = append(out, ref)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate %s runs: %w", kind, err)
	}
	return out, nil
}

const deleteChunk = 500

func (s *Store) Prune(ctx context.Context, kind Kind, dropRuns, dropSkipped []int64) error {
	table, err := tableOf(kind)
	if err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin run history prune: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	for _, query := range []string{
		`DELETE FROM run_results WHERE run_kind = ? AND run_id NOT IN (SELECT id FROM ` + table.name + `)`,
		`DELETE FROM run_result_counts WHERE run_kind = ? AND run_id NOT IN (SELECT id FROM ` + table.name + `)`,
	} {
		if _, err := tx.ExecContext(ctx, query, string(kind)); err != nil {
			return fmt.Errorf("prune %s results without a run: %w", kind, err)
		}
	}

	for start := 0; start < len(dropRuns); start += deleteChunk {
		chunk := dropRuns[start:min(start+deleteChunk, len(dropRuns))]
		in, args := idList(kind, chunk)
		for _, query := range []string{
			`DELETE FROM run_results WHERE run_kind = ? AND run_id IN (` + in + `)`,
			`DELETE FROM run_result_counts WHERE run_kind = ? AND run_id IN (` + in + `)`,
		} {
			if _, err := tx.ExecContext(ctx, query, args...); err != nil {
				return fmt.Errorf("prune %s run results: %w", kind, err)
			}
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM `+table.name+` WHERE id IN (`+in+`)`, args[1:]...); err != nil {
			return fmt.Errorf("prune %s runs: %w", kind, err)
		}
	}
	for start := 0; start < len(dropSkipped); start += deleteChunk {
		chunk := dropSkipped[start:min(start+deleteChunk, len(dropSkipped))]
		in, args := idList(kind, chunk)
		if _, err := tx.ExecContext(ctx, `DELETE FROM run_results WHERE run_kind = ? AND result_class = 'skipped' AND run_id IN (`+in+`)`, args...); err != nil {
			return fmt.Errorf("prune skipped %s run results: %w", kind, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit run history prune: %w", err)
	}
	return nil
}

func idList(kind Kind, ids []int64) (string, []any) {
	args := make([]any, 0, len(ids)+1)
	args = append(args, string(kind))
	for _, id := range ids {
		args = append(args, id)
	}
	return placeholders(len(ids)), args
}

func (s *Store) MatchCounts(ctx context.Context, kind Kind, runID int64, filter Filter) ([]ReasonCount, error) {
	where, args := filterClause(kind, runID, filter)
	return s.reasonCounts(ctx, `
		SELECT reason, result_class, COUNT(*)
		FROM run_results
		WHERE `+where+`
		GROUP BY reason, result_class
		ORDER BY reason`, args)
}

func (s *Store) reasonCounts(ctx context.Context, query string, args []any) ([]ReasonCount, error) {
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("count run results by reason: %w", err)
	}
	defer rows.Close()
	var out []ReasonCount
	for rows.Next() {
		var count ReasonCount
		if err := rows.Scan(&count.Reason, &count.Class, &count.Count); err != nil {
			return nil, fmt.Errorf("scan run result count: %w", err)
		}
		out = append(out, count)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate run result counts: %w", err)
	}
	return out, nil
}
