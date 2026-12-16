// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestTopCandidateMatchType(t *testing.T) {
	require.Equal(t, "release-match", topCandidateMatchType(map[string]int{"size": 0}))
	require.Equal(t, "size", topCandidateMatchType(map[string]int{"size": 2, "release-match": 1}))
}
