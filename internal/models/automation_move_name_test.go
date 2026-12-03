// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestImportedNameCountsUpPastEveryTakenName(t *testing.T) {
	require.Equal(t, "Clean up", importedName("Clean up", []string{"Other"}))
	require.Equal(t, "Clean up (imported)", importedName("Clean up", []string{"clean UP"}))
	require.Equal(t, "Clean up (imported 3)", importedName("Clean up", []string{"clean up", "Clean Up (Imported)", "CLEAN UP (IMPORTED 2)"}))
}
