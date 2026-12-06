// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"

	"github.com/autobrr/qui/internal/services/runhistory"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func testRunHistory(tb testing.TB) *runhistory.History {
	tb.Helper()
	return runhistory.New(testdb.NewMigratedSQLite(tb, "run-history"), nil)
}
