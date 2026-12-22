// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package scheduleddelete

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	putChunk    = 100
	deleteChunk = 500
	dropTimeout = 10 * time.Second
)

type Torrent struct {
	Hash    string
	AddedOn int64
}

type Schedule struct {
	Torrent
	Terms     Terms
	CreatedAt time.Time
	owed      *models.BlockedTorrent
}

type Deletion struct {
	Torrent
	Name    string
	Tracker string
}

type blocklist interface {
	Upsert(ctx context.Context, instanceID int, hash infohash.Hash, note string, torrent models.BlockedTorrent) (*models.CrossSeedBlocklistEntry, error)
}

type Module struct {
	db        dbinterface.Querier
	blocklist blocklist
	now       func() time.Time

	writeMu    sync.Mutex
	mu         sync.RWMutex
	byInstance map[int]map[string]Schedule
	rows       map[int]map[string]qbittorrent.ScheduledDelete
	onChange   atomic.Pointer[func(instanceID int)]
}

func New(ctx context.Context, db dbinterface.Querier, blocklist blocklist) (*Module, error) {
	m := &Module{db: db, blocklist: blocklist, now: time.Now, byInstance: make(map[int]map[string]Schedule), rows: make(map[int]map[string]qbittorrent.ScheduledDelete)}
	rows, err := db.QueryContext(ctx, `
		SELECT instance_id, torrent_hash, added_on, seeding_time_seconds, ratio, delete_files, block_cross_seeds, created_at, block_owed, owed_torrent_name, owed_tracker
		FROM scheduled_deletes
	`)
	if err != nil {
		return nil, fmt.Errorf("read the Scheduled deletes: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var (
			instanceID  int
			schedule    Schedule
			seedingTime *int64
			ratio       *float64
			owed        bool
			owedTorrent models.BlockedTorrent
		)
		if err := rows.Scan(&instanceID, &schedule.Hash, &schedule.AddedOn, &seedingTime, &ratio,
			&schedule.Terms.deleteFiles, &schedule.Terms.blockCrossSeeds, &schedule.CreatedAt, &owed, &owedTorrent.Name, &owedTorrent.Tracker); err != nil {
			return nil, fmt.Errorf("read a Scheduled delete: %w", err)
		}
		if seedingTime != nil {
			schedule.Terms.seedingTimeSeconds = *seedingTime
		}
		if ratio != nil {
			schedule.Terms.ratio = *ratio
		}
		schedule.CreatedAt = schedule.CreatedAt.UTC()
		if owed {
			schedule.owed = &owedTorrent
		}
		m.put(instanceID, schedule)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read the Scheduled deletes: %w", err)
	}
	for instanceID := range m.byInstance {
		m.publishRows(instanceID)
	}
	return m, nil
}

func (m *Module) Schedule(ctx context.Context, instanceID int, torrents []Torrent, terms Terms) error {
	if len(torrents) == 0 {
		return nil
	}
	m.writeMu.Lock()
	defer m.writeMu.Unlock()

	createdAt := m.now().UTC()
	seedingTime, ratio := terms.nullable()
	err := m.inTx(ctx, func(tx dbinterface.TxQuerier) error {
		for chunk := range slices.Chunk(torrents, putChunk) {
			query := dbinterface.BuildQueryWithPlaceholders(`
				INSERT INTO scheduled_deletes (instance_id, torrent_hash, added_on, seeding_time_seconds, ratio, delete_files, block_cross_seeds, created_at)
				VALUES %s
				ON CONFLICT(instance_id, torrent_hash) DO UPDATE SET
					added_on = excluded.added_on,
					seeding_time_seconds = excluded.seeding_time_seconds,
					ratio = excluded.ratio,
					delete_files = excluded.delete_files,
					block_cross_seeds = excluded.block_cross_seeds,
					created_at = excluded.created_at,
					block_owed = FALSE
			`, 8, len(chunk))
			args := make([]any, 0, 8*len(chunk))
			for _, torrent := range chunk {
				args = append(args, instanceID, torrent.Hash, torrent.AddedOn, seedingTime, ratio, terms.deleteFiles, terms.blockCrossSeeds, createdAt)
			}
			if _, err := tx.ExecContext(ctx, query, args...); err != nil {
				return fmt.Errorf("save Scheduled deletes: %w", err)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}

	m.mu.Lock()
	for _, torrent := range torrents {
		m.put(instanceID, Schedule{Torrent: torrent, Terms: terms, CreatedAt: createdAt})
	}
	m.publishRows(instanceID)
	m.mu.Unlock()
	m.changed(instanceID)
	return nil
}

func (m *Module) Cancel(ctx context.Context, instanceID int, hashes []string) error {
	m.writeMu.Lock()
	defer m.writeMu.Unlock()

	m.mu.RLock()
	scheduled := slices.DeleteFunc(slices.Clone(hashes), func(hash string) bool {
		_, ok := m.byInstance[instanceID][hash]
		return !ok
	})
	m.mu.RUnlock()
	if len(scheduled) == 0 {
		return nil
	}

	if err := m.deleteRows(ctx, instanceID, scheduled); err != nil {
		return err
	}
	m.forget(instanceID, scheduled)
	return nil
}

func (m *Module) Lookup(instanceID int, hash string) (Schedule, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	schedule, ok := m.byInstance[instanceID][hash]
	return schedule, ok
}

func (m *Module) ScheduledDeletes(instanceID int) map[string]qbittorrent.ScheduledDelete {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.rows[instanceID]
}

func (m *Module) OnChange(notify func(instanceID int)) {
	m.onChange.Store(&notify)
}

func (m *Module) List(instanceID int) []Schedule {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return slices.Collect(maps.Values(m.byInstance[instanceID]))
}

func (m *Module) MarkBlocksOwed(ctx context.Context, instanceID int, torrents []Deletion) error {
	m.writeMu.Lock()
	defer m.writeMu.Unlock()

	m.mu.RLock()
	owed := slices.DeleteFunc(slices.Clone(torrents), func(torrent Deletion) bool {
		current, ok := m.byInstance[instanceID][torrent.Hash]
		return !ok || current.Torrent != torrent.Torrent || !current.Terms.blockCrossSeeds
	})
	m.mu.RUnlock()
	if len(owed) == 0 {
		return nil
	}

	err := m.inTx(ctx, func(tx dbinterface.TxQuerier) error {
		for _, torrent := range owed {
			if _, err := tx.ExecContext(ctx, `
				UPDATE scheduled_deletes SET block_owed = TRUE, owed_torrent_name = ?, owed_tracker = ?
				WHERE instance_id = ? AND torrent_hash = ?
			`, torrent.Name, torrent.Tracker, instanceID, torrent.Hash); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("mark the Blocklist entries as owed: %w", err)
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	for _, torrent := range owed {
		schedule := m.byInstance[instanceID][torrent.Hash]
		schedule.owed = &models.BlockedTorrent{Name: torrent.Name, Tracker: torrent.Tracker}
		m.byInstance[instanceID][torrent.Hash] = schedule
	}
	return nil
}

func (m *Module) Deleted(ctx context.Context, instanceID int, torrents []Torrent) {
	m.drop(ctx, instanceID, torrents, "automation run")
}

func (m *Module) Owed(instanceID int) []Torrent {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var owed []Torrent
	for _, schedule := range m.byInstance[instanceID] {
		if schedule.owed != nil {
			owed = append(owed, schedule.Torrent)
		}
	}
	return owed
}

func (m *Module) HandleSyncUpdate(instanceID int, update qbt.SyncUpdate) {
	if update.Snapshot == nil {
		return
	}
	m.mu.RLock()
	schedules := m.byInstance[instanceID]
	var scheduled []string
	if len(schedules) > 0 {
		for _, hash := range update.Changes.Torrents {
			if _, ok := schedules[hash]; ok {
				scheduled = append(scheduled, hash)
			}
		}
	}
	var gone []Torrent
	if len(scheduled) > 0 {
		for _, torrent := range qbittorrent.NewHashIndex(update.Snapshot).Torrents(infohash.ParseAll(scheduled)) {
			if schedule, ok := schedules[torrent.Hash]; ok && torrent.AddedOn != schedule.AddedOn {
				gone = append(gone, schedule.Torrent)
			}
		}
	}
	m.mu.RUnlock()
	m.dropForSync(instanceID, gone)
}

func (m *Module) HandleTorrentsRemoved(instanceID int, hashes []string) {
	m.mu.RLock()
	schedules := m.byInstance[instanceID]
	var gone []Torrent
	for _, hash := range hashes {
		if schedule, ok := schedules[hash]; ok {
			gone = append(gone, schedule.Torrent)
		}
	}
	m.mu.RUnlock()
	m.dropForSync(instanceID, gone)
}

func (m *Module) HandleTrackerHealthUpdated(int) {}

func (m *Module) HandleSyncError(int, error) {}

func (m *Module) dropForSync(instanceID int, torrents []Torrent) {
	if len(torrents) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), dropTimeout)
	defer cancel()
	m.drop(ctx, instanceID, torrents, "removal that the sync reported")
}

func (m *Module) drop(ctx context.Context, instanceID int, torrents []Torrent, cause string) {
	settled := m.writeOwedBlocks(ctx, instanceID, torrents, cause)

	m.writeMu.Lock()
	defer m.writeMu.Unlock()

	m.mu.RLock()
	hashes := make([]string, 0, len(settled))
	for _, seen := range settled {
		if schedule, ok := m.byInstance[instanceID][seen.Hash]; ok && schedule.Torrent == seen.Torrent && schedule.owed == seen.owed {
			hashes = append(hashes, seen.Hash)
		}
	}
	m.mu.RUnlock()
	if len(hashes) == 0 {
		return
	}

	if err := m.deleteRows(ctx, instanceID, hashes); err != nil {
		log.Warn().Err(err).Int("instanceID", instanceID).Int("count", len(hashes)).Str("cause", cause).Msg("scheduled delete: could not drop the schedules of torrents that are gone")
		return
	}
	m.forget(instanceID, hashes)
}

func (m *Module) writeOwedBlocks(ctx context.Context, instanceID int, torrents []Torrent, cause string) []Schedule {
	m.mu.RLock()
	gone := make([]Schedule, 0, len(torrents))
	for _, torrent := range torrents {
		if schedule, ok := m.byInstance[instanceID][torrent.Hash]; ok && schedule.Torrent == torrent {
			gone = append(gone, schedule)
		}
	}
	m.mu.RUnlock()

	settled := make([]Schedule, 0, len(gone))
	var failed int
	var lastErr error
	for _, schedule := range gone {
		if schedule.owed != nil {
			hash, _ := infohash.Parse(schedule.Hash)
			if _, err := m.blocklist.Upsert(ctx, instanceID, hash, "", *schedule.owed); err != nil {
				failed++
				lastErr = err
				continue
			}
		}
		settled = append(settled, schedule)
	}
	if failed > 0 {
		log.Warn().Err(lastErr).Int("instanceID", instanceID).Int("count", failed).Str("cause", cause).Msg("scheduled delete: could not put deleted torrents on the Blocklist, the next run tries again")
	}
	return settled
}

func (m *Module) deleteRows(ctx context.Context, instanceID int, hashes []string) error {
	return m.inTx(ctx, func(tx dbinterface.TxQuerier) error {
		for chunk := range slices.Chunk(hashes, deleteChunk) {
			query := `DELETE FROM scheduled_deletes WHERE instance_id = ? AND torrent_hash IN (` +
				strings.TrimSuffix(strings.Repeat("?,", len(chunk)), ",") + `)`
			args := make([]any, 0, 1+len(chunk))
			args = append(args, instanceID)
			for _, hash := range chunk {
				args = append(args, hash)
			}
			if _, err := tx.ExecContext(ctx, query, args...); err != nil {
				return fmt.Errorf("delete Scheduled deletes: %w", err)
			}
		}
		return nil
	})
}

func (m *Module) forget(instanceID int, hashes []string) {
	m.mu.Lock()
	for _, hash := range hashes {
		delete(m.byInstance[instanceID], hash)
	}
	m.publishRows(instanceID)
	m.mu.Unlock()
	m.changed(instanceID)
}

func (m *Module) publishRows(instanceID int) {
	schedules := m.byInstance[instanceID]
	if len(schedules) == 0 {
		delete(m.rows, instanceID)
		return
	}
	rows := make(map[string]qbittorrent.ScheduledDelete, len(schedules))
	values := make([]qbittorrent.ScheduledDeleteRow, 0, len(schedules))
	for hash, schedule := range schedules {
		seedingTime, _ := schedule.Terms.SeedingTimeSeconds()
		ratio, _ := schedule.Terms.Ratio()
		values = append(values, qbittorrent.ScheduledDeleteRow{
			SeedingTimeSeconds: seedingTime,
			Ratio:              ratio,
			DeleteFiles:        schedule.Terms.DeleteFiles(),
			BlockCrossSeeds:    schedule.Terms.BlockCrossSeeds(),
		})
		rows[hash] = qbittorrent.ScheduledDelete{AddedOn: schedule.AddedOn, Row: &values[len(values)-1]}
	}
	m.rows[instanceID] = rows
}

func (m *Module) changed(instanceID int) {
	if notify := m.onChange.Load(); notify != nil {
		(*notify)(instanceID)
	}
}

func (m *Module) put(instanceID int, schedule Schedule) {
	schedules := m.byInstance[instanceID]
	if schedules == nil {
		schedules = make(map[string]Schedule)
		m.byInstance[instanceID] = schedules
	}
	schedules[schedule.Hash] = schedule
}

func (m *Module) inTx(ctx context.Context, write func(tx dbinterface.TxQuerier) error) error {
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin transaction: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if err := write(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit transaction: %w", err)
	}
	return nil
}
