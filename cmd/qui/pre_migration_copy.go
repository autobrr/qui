// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"fmt"
	"io"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/services/systemnotice"
)

func reportPreMigrationCopy(notices *systemnotice.Module, copied database.PreMigrationCopy) {
	if copied.Err != nil {
		notices.Open(systemnotice.PreMigrationCopyFailed, copied.Err.Error())
	}
}

func printPreMigrationCopyWarning(w io.Writer, copied database.PreMigrationCopy) {
	if copied.Err != nil {
		fmt.Fprintf(w, "Warning: qui could not save a copy of the database for this update, so there is no way back to the previous version. Cause: %v\n", copied.Err)
	}
}
