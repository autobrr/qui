// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/version"
)

func TestUpdateSettingsStoreKeepsTheChosenChannel(t *testing.T) {
	store := models.NewUpdateSettingsStore(testdb.NewMigratedSQLite(t, "update-settings"))
	ctx := t.Context()

	channel, err := store.Channel(ctx)
	require.NoError(t, err)
	require.Empty(t, channel)

	require.NoError(t, store.SetChannel(ctx, version.ChannelNightly))
	require.NoError(t, store.SetChannel(ctx, version.ChannelStable))

	channel, err = store.Channel(ctx)
	require.NoError(t, err)
	require.Equal(t, version.ChannelStable, channel)
}
