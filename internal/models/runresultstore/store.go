// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runresultstore

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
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
	name  string
	group string
}

var runTables = map[Kind]runTable{
	KindRSS:     {name: "cross_seed_runs", group: "0"},
	KindLibrary: {name: "cross_seed_search_runs", group: "instance_id"},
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
	Recheck               string
	MissingBytes          int64
}

type ReasonCount struct {
	Reason string
	Class  string
	Count  int
}

type RunRef struct {
	ID        int64
	Group     int64
	StartedAt time.Time
}

type Filter struct {
	Class    string
	Reason   string
	Query    string
	AfterSeq int64
	UpToSeq  int64
}

type Store struct {
	db dbinterface.Querier
}

func New(db dbinterface.Querier) *Store {
	return &Store{db: db}
}

const appendChunk = 200

const rowColumns = 17

func (s *Store) Append(ctx context.Context, kind Kind, runID int64, rows []Row) error {
	if len(rows) == 0 {
		return nil
	}
	if _, err := tableOf(kind); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin run results append: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	counts := make(map[string]ReasonCount)
	order := make([]string, 0)
	for start := 0; start < len(rows); start += appendChunk {
		chunk := rows[start:min(start+appendChunk, len(rows))]
		query := dbinterface.BuildQueryWithPlaceholders(`
			INSERT INTO run_results (
				run_kind, run_id, seq, result_class, reason, release_title, indexer_name,
				torrent_hash, torrent_name, instance_id, instance_name,
				crossseed_instance_id, crossseed_instance_name, detail, created_at, recheck, missing_bytes
			) VALUES %s
			ON CONFLICT (run_kind, run_id, seq) DO NOTHING
			RETURNING reason, result_class`, rowColumns, len(chunk))
		args := make([]any, 0, len(chunk)*rowColumns)
		for _, row := range chunk {
			args = append(args, string(kind), runID, row.Seq, row.Class, row.Reason, row.ReleaseTitle, row.IndexerName,
				row.TorrentHash, row.TorrentName, nullInt(row.InstanceID), row.InstanceName,
				nullInt(row.CrossSeedInstanceID), row.CrossSeedInstanceName, row.Detail, row.CreatedAt.UTC(), row.Recheck, row.MissingBytes)
		}
		inserted, err := tx.QueryContext(ctx, query, args...)
		if err != nil {
			return fmt.Errorf("insert run results: %w", err)
		}
		for inserted.Next() {
			var reason, class string
			if err := inserted.Scan(&reason, &class); err != nil {
				inserted.Close()
				return fmt.Errorf("scan inserted run result: %w", err)
			}
			count, seen := counts[reason]
			if !seen {
				order = append(order, reason)
				count = ReasonCount{Reason: reason, Class: class}
			}
			count.Count++
			counts[reason] = count
		}
		if err := inserted.Close(); err != nil {
			return fmt.Errorf("close inserted run results: %w", err)
		}
		if err := inserted.Err(); err != nil {
			return fmt.Errorf("insert run results: %w", err)
		}
	}
	if len(order) == 0 {
		return tx.Commit()
	}

	query := dbinterface.BuildQueryWithPlaceholders(`
		INSERT INTO run_result_counts (run_kind, run_id, reason, result_class, result_count)
		VALUES %s
		ON CONFLICT (run_kind, run_id, reason)
		DO UPDATE SET result_count = run_result_counts.result_count + excluded.result_count`, 5, len(order))
	args := make([]any, 0, len(order)*5)
	for _, reason := range order {
		count := counts[reason]
		args = append(args, string(kind), runID, count.Reason, count.Class, count.Count)
	}
	if _, err := tx.ExecContext(ctx, query, args...); err != nil {
		return fmt.Errorf("count run results: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit run results append: %w", err)
	}
	return nil
}

func nullInt(value int) sql.NullInt64 {
	return sql.NullInt64{Int64: int64(value), Valid: value != 0}
}

func (s *Store) Counts(ctx context.Context, kind Kind, runIDs []int64) (map[int64][]ReasonCount, error) {
	out := make(map[int64][]ReasonCount, len(runIDs))
	if len(runIDs) == 0 {
		return out, nil
	}
	args := make([]any, 0, len(runIDs)+1)
	args = append(args, string(kind))
	for _, id := range runIDs {
		args = append(args, id)
	}
	query := `
		SELECT run_id, reason, result_class, result_count
		FROM run_result_counts
		WHERE run_kind = ? AND run_id IN (` + placeholders(len(runIDs)) + `)
		ORDER BY run_id, reason`
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("read run result counts: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var runID int64
		var count ReasonCount
		if err := rows.Scan(&runID, &count.Reason, &count.Class, &count.Count); err != nil {
			return nil, fmt.Errorf("scan run result count: %w", err)
		}
		out[runID] = append(out[runID], count)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate run result counts: %w", err)
	}
	return out, nil
}

func (s *Store) FinishRecheck(ctx context.Context, runID, seq int64, status string, missing int64) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE run_results SET recheck = ?, missing_bytes = ?
		WHERE run_kind = 'library' AND run_id = ? AND seq = ? AND recheck = 'checking'`, status, missing, runID, seq)
	return err
}

func (s *Store) InterruptRechecks(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE run_results SET recheck = 'unavailable'
		WHERE run_kind = 'library' AND recheck = 'checking'`)
	return err
}

func (s *Store) RecheckCounts(ctx context.Context, runIDs []int64) (map[int64]map[string]int, error) {
	if len(runIDs) == 0 {
		return nil, nil
	}
	args := make([]any, len(runIDs))
	for i, id := range runIDs {
		args[i] = id
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT run_id, recheck, COUNT(*) FROM run_results
		WHERE run_kind = 'library' AND recheck <> '' AND run_id IN (`+placeholders(len(args))+`)
		GROUP BY run_id, recheck`, args...)
	if err != nil {
		return nil, fmt.Errorf("read recheck counts: %w", err)
	}
	defer rows.Close()
	out := make(map[int64]map[string]int)
	for rows.Next() {
		var runID int64
		var status string
		var count int
		if err := rows.Scan(&runID, &status, &count); err != nil {
			return nil, fmt.Errorf("scan recheck count: %w", err)
		}
		if out[runID] == nil {
			out[runID] = make(map[string]int)
		}
		out[runID][status] = count
	}
	return out, rows.Err()
}

func (s *Store) MaxSeq(ctx context.Context, kind Kind, runID int64) (int64, error) {
	var seq sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT MAX(seq) FROM run_results WHERE run_kind = ? AND run_id = ?`, string(kind), runID).Scan(&seq)
	if err != nil {
		return 0, fmt.Errorf("read last run result: %w", err)
	}
	return seq.Int64, nil
}

func (s *Store) HasClass(ctx context.Context, kind Kind, runID int64, class string) (bool, error) {
	var found int
	err := s.db.QueryRowContext(ctx, `
		SELECT 1 FROM run_results
		WHERE run_kind = ? AND run_id = ? AND result_class = ?
		LIMIT 1`, string(kind), runID, class).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("look up run results of class %s: %w", class, err)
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
		       instance_id, instance_name, crossseed_instance_id, crossseed_instance_name, detail, created_at, recheck, missing_bytes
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
			&instanceID, &row.InstanceName, &crossSeedInstanceID, &row.CrossSeedInstanceName, &row.Detail, &row.CreatedAt, &row.Recheck, &row.MissingBytes); err != nil {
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
	rows, err := s.db.QueryContext(ctx, `SELECT id, `+table.group+`, started_at FROM `+table.name)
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
	rows, err := s.db.QueryContext(ctx, `
		SELECT reason, result_class, COUNT(*)
		FROM run_results
		WHERE `+where+`
		GROUP BY reason, result_class
		ORDER BY reason`, args...)
	if err != nil {
		return nil, fmt.Errorf("count matching run results: %w", err)
	}
	defer rows.Close()
	var out []ReasonCount
	for rows.Next() {
		var count ReasonCount
		if err := rows.Scan(&count.Reason, &count.Class, &count.Count); err != nil {
			return nil, fmt.Errorf("scan matching run result count: %w", err)
		}
		out = append(out, count)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate matching run result counts: %w", err)
	}
	return out, nil
}
