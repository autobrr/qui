// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/services/transfer"
)

func TestTheRegistryKnowsAHelperFromItsRowPostgresIntegration(t *testing.T) {
	t.Parallel()

	engines(t, func(t *testing.T, db *database.DB) {
		store := open(t, db)
		helper := transfer.Helper{InstanceID: target, Hash: hashOf("ffff"), Random: []byte("salt"), Owner: transfer.OwnerShare, OwnerID: 4}
		require.False(t, store.IsHelper(target, hashOf("ffff").String()))

		require.NoError(t, store.RegisterHelper(t.Context(), helper))
		require.NoError(t, store.RegisterHelper(t.Context(), helper), "recovery registers the helper that it adds again")

		require.True(t, store.IsHelper(target, hashOf("ffff").String()))
		require.Equal(t, "share", store.HelperKind(target, hashOf("ffff")))
		require.False(t, store.IsHelper(source, hashOf("ffff").String()), "the row names one instance")

		reopened := open(t, db)
		require.True(t, reopened.IsHelper(target, hashOf("ffff").String()))
		helpers, err := reopened.HelpersOf(t.Context(), transfer.OwnerShare, 4)
		require.NoError(t, err)
		require.Len(t, helpers, 1)
		require.False(t, helpers[0].CreatedAt.IsZero())
		helpers[0].CreatedAt = time.Time{}
		require.Equal(t, helper, helpers[0])

		other := helper
		other.OwnerID = 5
		require.ErrorIs(t, store.RegisterHelper(t.Context(), other), transfer.ErrHelperOwned)
	})
}
