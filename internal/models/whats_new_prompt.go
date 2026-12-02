// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"context"
	"database/sql"
	"errors"

	goversion "github.com/hashicorp/go-version"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/pkg/version"
)

type WhatsNewPromptStore struct {
	db dbinterface.Querier
}

func NewWhatsNewPromptStore(db dbinterface.Querier) *WhatsNewPromptStore {
	return &WhatsNewPromptStore{db: db}
}

func (s *WhatsNewPromptStore) RecordStart(ctx context.Context, running string, freshInstall bool) error {
	runningVersion := parseReleaseVersion(running)
	if runningVersion == nil {
		return nil
	}

	var lastVersion string
	err := s.db.QueryRowContext(ctx, `SELECT last_version FROM whats_new_prompt WHERE id = 1`).Scan(&lastVersion)
	if errors.Is(err, sql.ErrNoRows) {
		if freshInstall {
			return s.save(ctx, running, "")
		}
		return s.save(ctx, running, running)
	}
	if err != nil {
		return err
	}

	last := parseReleaseVersion(lastVersion)
	switch {
	case last == nil:
		return s.save(ctx, running, "")
	case runningVersion.GreaterThan(last):
		return s.save(ctx, running, running)
	case runningVersion.LessThan(last):
		return s.save(ctx, running, "")
	}
	return nil
}

func (s *WhatsNewPromptStore) PromptWaits(ctx context.Context, running string) (bool, error) {
	var promptVersion string
	err := s.db.QueryRowContext(ctx, `SELECT prompt_version FROM whats_new_prompt WHERE id = 1`).Scan(&promptVersion)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	waiting := parseReleaseVersion(promptVersion)
	runningVersion := parseReleaseVersion(running)
	return waiting != nil && runningVersion != nil && waiting.Equal(runningVersion), nil
}

func (s *WhatsNewPromptStore) ClearPrompt(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `UPDATE whats_new_prompt SET prompt_version = '', updated_at = CURRENT_TIMESTAMP WHERE id = 1`)
	return err
}

func (s *WhatsNewPromptStore) save(ctx context.Context, lastVersion, promptVersion string) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO whats_new_prompt (id, last_version, prompt_version)
		VALUES (1, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			last_version = excluded.last_version,
			prompt_version = excluded.prompt_version,
			updated_at = CURRENT_TIMESTAMP
	`, lastVersion, promptVersion)
	return err
}

func parseReleaseVersion(raw string) *goversion.Version {
	if version.IsDevelop(raw) {
		return nil
	}
	parsed, err := goversion.NewVersion(raw)
	if err != nil {
		return nil
	}
	return parsed
}
