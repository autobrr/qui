// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"fmt"

	"github.com/autobrr/qui/pkg/infohash"
)

func (s *Store) RegisterHelper(ctx context.Context, h Helper) error {
	hash := h.Hash.String()
	result, err := s.db.ExecContext(ctx, `INSERT INTO helper_torrents (instance_id, hash, random, owner_kind, owner_id)
		VALUES (?, ?, ?, ?, ?) ON CONFLICT (instance_id, hash) DO NOTHING`,
		h.InstanceID, hash, h.Random, string(h.Owner), h.OwnerID)
	if err != nil {
		return fmt.Errorf("register helper torrent: %w", err)
	}
	if n, err := result.RowsAffected(); err != nil {
		return fmt.Errorf("register helper torrent: %w", err)
	} else if n == 0 {
		var owner string
		var ownerID int64
		if err := s.db.QueryRowContext(ctx, `SELECT owner_kind, owner_id FROM helper_torrents WHERE instance_id = ? AND hash = ?`,
			h.InstanceID, hash).Scan(&owner, &ownerID); err != nil {
			return fmt.Errorf("read registered helper torrent: %w", err)
		}
		if OwnerKind(owner) != h.Owner || ownerID != h.OwnerID {
			return fmt.Errorf("%w: %s on instance %d", ErrHelperOwned, hash, h.InstanceID)
		}
	}

	s.mu.Lock()
	s.helpers[torrentKey{h.InstanceID, h.Hash}] = helperOwner{h.Owner, h.OwnerID}
	s.mu.Unlock()
	return nil
}

func (s *Store) HelpersOf(ctx context.Context, owner OwnerKind, ownerID int64) ([]Helper, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT instance_id, hash, random, owner_kind, owner_id, created_at
		FROM helper_torrents WHERE owner_kind = ? AND owner_id = ? ORDER BY instance_id, hash`, string(owner), ownerID)
	if err != nil {
		return nil, fmt.Errorf("read helper torrents: %w", err)
	}
	defer rows.Close()
	var helpers []Helper
	for rows.Next() {
		var (
			h          Helper
			hash, kind string
		)
		if err := rows.Scan(&h.InstanceID, &hash, &h.Random, &kind, &h.OwnerID, &h.CreatedAt); err != nil {
			return nil, fmt.Errorf("read helper torrents: %w", err)
		}
		h.Hash, _ = infohash.Parse(hash)
		h.Owner = OwnerKind(kind)
		helpers = append(helpers, h)
	}
	return helpers, rows.Err()
}

func (s *Store) RemoveHelpers(ctx context.Context, owner OwnerKind, ownerID int64) error {
	helpers, err := s.HelpersOf(ctx, owner, ownerID)
	if err != nil {
		return err
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM helper_torrents WHERE owner_kind = ? AND owner_id = ?`, string(owner), ownerID); err != nil {
		return fmt.Errorf("remove helper torrents: %w", err)
	}
	s.mu.Lock()
	for _, h := range helpers {
		delete(s.helpers, torrentKey{h.InstanceID, h.Hash})
	}
	s.mu.Unlock()
	return nil
}

func (s *Store) IsHelper(instanceID int, hash string) bool {
	parsed, err := infohash.Parse(hash)
	return err == nil && s.HelperKind(instanceID, parsed) != ""
}

func (s *Store) HelperKind(instanceID int, hash infohash.Hash) string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if len(s.helpers) == 0 {
		return ""
	}
	return string(s.helpers[torrentKey{instanceID, hash}].kind)
}

func (s *Store) HelperKinds(instanceID int) map[string]string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var kinds map[string]string
	for key, owner := range s.helpers {
		if key.instanceID != instanceID {
			continue
		}
		if kinds == nil {
			kinds = make(map[string]string)
		}
		kinds[key.hash.String()] = string(owner.kind)
	}
	return kinds
}
