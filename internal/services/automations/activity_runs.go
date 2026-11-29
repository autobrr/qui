// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"context"
	"errors"

	"github.com/autobrr/qui/internal/models"
)

var ErrActivityRunNotFound = errors.New("activity run not found")

func (s *Service) GetActivityRun(ctx context.Context, instanceID int, activityID int, limit int, offset int) (*models.ActivityTorrentPage, error) {
	if s == nil || s.activityStore == nil {
		return nil, ErrActivityRunNotFound
	}

	page, err := s.activityStore.ListTorrents(ctx, instanceID, activityID, limit, offset)
	if err != nil {
		return nil, err
	}
	if page.Total == 0 {
		return nil, ErrActivityRunNotFound
	}
	return &page, nil
}
