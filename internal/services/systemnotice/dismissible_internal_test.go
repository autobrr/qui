// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package systemnotice

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestEachListedNoticeSaysWhatDismissDoes(t *testing.T) {
	t.Parallel()
	for kind, def := range definitions {
		t.Run(string(kind), func(t *testing.T) {
			t.Parallel()
			notices := New(nil)
			notices.Open(kind, "cause")

			listed := notices.List()
			require.Len(t, listed, 1)
			require.Equal(t, def.dismissible, listed[0].Dismissible)

			err := notices.Dismiss(t.Context(), kind)
			require.Equal(t, listed[0].Dismissible, !errors.Is(err, ErrNotDismissible))
		})
	}
}
