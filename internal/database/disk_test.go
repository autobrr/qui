// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"testing"

	"github.com/stretchr/testify/require"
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
