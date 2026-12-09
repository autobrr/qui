// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"fmt"
	"path"
	"slices"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
)

type LeftCrossSeed struct {
	SourceInstanceID int
	Hash             infohash.Hash
	TargetInstanceID int
	MovedHash        infohash.Hash
	SeparateCopy     bool
	CreatedAt        time.Time
}

func (s *Store) loadLeft(ctx context.Context) error {
	rows, err := s.db.QueryContext(ctx, `SELECT source_instance_id, hash, target_instance_id, moved_hash, separate_copy, created_at
		FROM transfer_left_cross_seeds`)
	if err != nil {
		return fmt.Errorf("read left cross-seeds: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var (
			e           LeftCrossSeed
			hash, moved string
		)
		if err := rows.Scan(&e.SourceInstanceID, &hash, &e.TargetInstanceID, &moved, &e.SeparateCopy, &e.CreatedAt); err != nil {
			return fmt.Errorf("read left cross-seeds: %w", err)
		}
		e.Hash, _ = infohash.Parse(hash)
		e.MovedHash, _ = infohash.Parse(moved)
		s.keepLeft(e)
	}
	return rows.Err()
}

func (s *Store) keepLeft(e LeftCrossSeed) {
	key := torrentKey{e.SourceInstanceID, e.Hash}
	s.left[key] = append(slices.DeleteFunc(s.left[key], func(have LeftCrossSeed) bool { return have.sameAs(e) }), e)
}

func (e LeftCrossSeed) sameAs(other LeftCrossSeed) bool {
	return e.TargetInstanceID == other.TargetInstanceID && e.MovedHash == other.MovedHash
}

func (s *Store) Leave(ctx context.Context, entries []LeftCrossSeed) error {
	if len(entries) == 0 {
		return nil
	}
	s.leftWrites.Lock()
	defer s.leftWrites.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin write of left cross-seeds: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	for _, e := range entries {
		if _, err := tx.ExecContext(ctx, `INSERT INTO transfer_left_cross_seeds
				(source_instance_id, hash, target_instance_id, moved_hash, separate_copy, created_at) VALUES (?, ?, ?, ?, ?, ?)
				ON CONFLICT (source_instance_id, hash, target_instance_id, moved_hash)
				DO UPDATE SET separate_copy = excluded.separate_copy, created_at = excluded.created_at`,
			e.SourceInstanceID, e.Hash.String(), e.TargetInstanceID, e.MovedHash.String(), e.SeparateCopy, e.CreatedAt); err != nil {
			return fmt.Errorf("write left cross-seed %s: %w", e.Hash, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit left cross-seeds: %w", err)
	}
	s.mu.Lock()
	for _, e := range entries {
		s.keepLeft(e)
	}
	s.mu.Unlock()
	return nil
}

func (s *Store) LeftCrossSeeds(sourceInstanceID int, hash infohash.Hash) []LeftCrossSeed {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return slices.Clone(s.left[torrentKey{sourceInstanceID, hash}])
}

func (s *Store) ForgetLeft(ctx context.Context, sourceInstanceID int, hashes []infohash.Hash) error {
	s.leftWrites.Lock()
	defer s.leftWrites.Unlock()
	var gone []LeftCrossSeed
	s.mu.RLock()
	for _, hash := range hashes {
		gone = append(gone, s.left[torrentKey{sourceInstanceID, hash}]...)
	}
	s.mu.RUnlock()
	return s.forgetLeft(ctx, gone)
}

func (s *Store) ForgetGoneLeft(ctx context.Context, gone HelperGone, exists func(instanceID int) bool) (int, error) {
	s.leftWrites.Lock()
	defer s.leftWrites.Unlock()
	var dropped []LeftCrossSeed
	s.mu.RLock()
	for _, entries := range s.left {
		for _, e := range entries {
			if !exists(e.SourceInstanceID) || !exists(e.TargetInstanceID) ||
				gone != nil && (gone(e.SourceInstanceID, e.Hash.String(), e.CreatedAt) || gone(e.TargetInstanceID, e.MovedHash.String(), e.CreatedAt)) {
				dropped = append(dropped, e)
			}
		}
	}
	s.mu.RUnlock()
	return len(dropped), s.forgetLeft(ctx, dropped)
}

func (s *Store) forgetLeft(ctx context.Context, entries []LeftCrossSeed) error {
	if len(entries) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin remove of left cross-seeds: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	for _, e := range entries {
		if _, err := tx.ExecContext(ctx, `DELETE FROM transfer_left_cross_seeds
				WHERE source_instance_id = ? AND hash = ? AND target_instance_id = ? AND moved_hash = ?`,
			e.SourceInstanceID, e.Hash.String(), e.TargetInstanceID, e.MovedHash.String()); err != nil {
			return fmt.Errorf("remove left cross-seed %s: %w", e.Hash, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit remove of left cross-seeds: %w", err)
	}
	s.mu.Lock()
	for _, e := range entries {
		key := torrentKey{e.SourceInstanceID, e.Hash}
		if s.left[key] = slices.DeleteFunc(s.left[key], e.sameAs); len(s.left[key]) == 0 {
			delete(s.left, key)
		}
	}
	s.mu.Unlock()
	return nil
}

type leftLinks struct {
	entry LeftCrossSeed
	moved string
	at    map[string]string
}

func (s *Service) linksFor(ctx context.Context, sourceID int, hash infohash.Hash, target *models.Instance, d fsops.PathDialect,
	files qbt.TorrentFiles) (leftLinks, string) {
	entries := slices.DeleteFunc(s.deps.Store.LeftCrossSeeds(sourceID, hash), func(e LeftCrossSeed) bool { return e.TargetInstanceID != target.ID })
	if len(entries) == 0 {
		return leftLinks{}, ""
	}
	for _, e := range entries {
		moved, err := s.read(ctx, target.ID, e.MovedHash, false)
		if err != nil || moved == nil {
			continue
		}
		listed, err := s.deps.Sync.GetTorrentFiles(ctx, target.ID, e.MovedHash.String(), qbittorrent.FileListRead{Freshness: qbittorrent.FilesUntilChanged()})
		if err != nil || listed == nil {
			return leftLinks{}, fmt.Sprintf("qui cannot read the files of %s on %s, so it copies the files that an earlier Transfer put there.", moved.Name, target.Name)
		}
		if at := pairs(d, moved.SavePath, files, *listed); len(at) > 0 {
			return leftLinks{entry: e, moved: moved.Name, at: at}, ""
		}
	}
	return leftLinks{}, target.Name + " no longer has a torrent with the same files that an earlier Transfer moved there, so qui copies the files."
}

func pairs(d fsops.PathDialect, savePath string, files, moved qbt.TorrentFiles) map[string]string {
	bySize := map[int64][]string{}
	for _, f := range moved {
		bySize[f.Size] = append(bySize[f.Size], f.Name)
	}
	at := map[string]string{}
	for _, f := range files {
		same := bySize[f.Size]
		if f.Size == 0 || len(same) == 0 {
			continue
		}
		name := same[0]
		if len(same) > 1 {
			i := slices.IndexFunc(same, func(other string) bool { return path.Base(other) == path.Base(f.Name) })
			if i < 0 {
				continue
			}
			name = same[i]
		}
		at[f.Name] = d.Join(d.Clean(savePath), d.FromSlash(name))
	}
	return at
}

func linksLand(ctx context.Context, files fsops.Backend, savePath string, links leftLinks, land map[string]bool) {
	d := files.Paths()
	dir := d.Clean(savePath)
	for {
		if _, err := files.Stat(ctx, dir); err == nil {
			break
		}
		parent := d.Dir(dir)
		if parent == dir {
			return
		}
		dir = parent
	}
	same := map[string]bool{}
	for name, to := range links.at {
		at := d.Join(d.Clean(savePath), d.FromSlash(name))
		key := fsops.NormalizePath(d, at)
		if land[key] {
			continue
		}
		if _, err := files.Stat(ctx, at); err == nil {
			continue
		}
		if _, err := files.Stat(ctx, to); err != nil {
			continue
		}
		folder := d.Dir(to)
		on, seen := same[folder]
		if !seen {
			ok, err := files.SameFilesystem(ctx, folder, dir)
			on = err == nil && ok
			same[folder] = on
		}
		if on {
			land[key] = true
		}
	}
}
