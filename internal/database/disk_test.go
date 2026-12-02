// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
)

func TestLowDiskLimit(t *testing.T) {
	t.Parallel()
	const (
		mb = 1_000_000
		gb = 1_000_000_000
	)
	tests := []struct {
		name  string
		total int64
		want  int64
	}{
		{name: "5% of a small disk", total: 10 * gb, want: 500 * mb},
		{name: "1 GB where 5% is the same", total: 20 * gb, want: 1 * gb},
		{name: "1 GB of a large disk", total: 100 * gb, want: 1 * gb},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			require.Equal(t, tt.want, LowDiskLimit(tt.total))
		})
	}
}

func TestACopyFitsWhenItLeavesTheLowDiskLimitFree(t *testing.T) {
	t.Parallel()
	const (
		mb = 1_000_000
		gb = 1_000_000_000
	)
	tests := []struct {
		name     string
		database int64
		free     int64
		total    int64
		want     bool
	}{
		{name: "fits with 1 GB left on a large disk", database: 2 * gb, free: 3 * gb, total: 100 * gb, want: true},
		{name: "free space above the database size but under 1 GB left", database: 2 * gb, free: 2500 * mb, total: 100 * gb, want: false},
		{name: "5% of a small disk left", database: 100 * mb, free: 600 * mb, total: 10 * gb, want: true},
		{name: "less than 5% of a small disk left", database: 100 * mb, free: 599 * mb, total: 10 * gb, want: false},
		{name: "free space below the database size", database: 2 * gb, free: 1 * gb, total: 100 * gb, want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			space := copySpace{databaseBytes: tt.database, disk: &fsops.StatfsResult{BytesAvailable: tt.free, BytesTotal: tt.total}}
			require.Equal(t, tt.want, space.fits())
		})
	}
}
