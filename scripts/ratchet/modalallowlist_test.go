// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestModalAllowlistProblems(t *testing.T) {
	was := map[string]string{"src/a.tsx": "Moves in #1.", "src/b.tsx": "Moves in #2."}
	assert.Empty(t, modalAllowlistProblems(map[string]string{"src/a.tsx": "Moves in #1.", "src/b.tsx": "Moves in #2."}, was))
	assert.Empty(t, modalAllowlistProblems(map[string]string{"src/b.tsx": "Moves in #2."}, was), "a migrated file leaves the list")
	assert.Empty(t, modalAllowlistProblems(map[string]string{}, was), "the last migration empties the list")
	assert.Equal(t, []string{
		"web/scripts/modal-migration-allowlist.json: src/c.tsx is new. This list only shrinks: open the modal with ResponsiveDialog or ConfirmDialog from web/src/components/kit, as docs/adr/0116-every-modal-goes-through-the-responsive-dialog-seam.md says, and delete the entry.",
	}, modalAllowlistProblems(map[string]string{"src/a.tsx": "Moves in #1.", "src/c.tsx": "A new dialog."}, was))
}
