// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/transfer"
)

func TestTheTransferDefaultsStartAtTheFactoryValuesAndKeepASavePostgresIntegration(t *testing.T) {
	t.Parallel()

	engines(t, func(t *testing.T, db *database.DB) {
		instances, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
		require.NoError(t, err)
		home, err := instances.Create(t.Context(), "home", "http://example.invalid", "", "", nil, nil, false, nil)
		require.NoError(t, err)

		fresh, err := open(t, db).Defaults(t.Context())
		require.NoError(t, err)
		require.Equal(t, transfer.Defaults{
			Placement: transfer.PlacementRequest{Category: transfer.FromSource(), Tags: []string{}, TagsFromSource: true},
			After:     transfer.AfterRemoveWithFiles,
			Way:       "auto",
		}, fresh)

		saved := transfer.Defaults{
			TargetInstanceID: home.ID,
			Placement:        transfer.PlacementRequest{SavePath: transfer.FromSource(), Category: transfer.Given("films"), Tags: []string{"moved", "handover"}},
			LeaveCrossSeeds:  true,
			After:            transfer.AfterKeepFiles,
			LeaveStopped:     true,
			Way:              "bittorrent",
		}
		require.NoError(t, open(t, db).SaveDefaults(t.Context(), saved))
		restarted, err := open(t, db).Defaults(t.Context())
		require.NoError(t, err)
		require.Equal(t, saved, restarted)

		require.NoError(t, instances.Delete(t.Context(), home.ID))
		afterDelete, err := open(t, db).Defaults(t.Context())
		require.NoError(t, err)
		require.Zero(t, afterDelete.TargetInstanceID, "a deleted target reads as no target")

		saved.TargetInstanceID = home.ID
		require.NoError(t, open(t, db).SaveDefaults(t.Context(), saved))
		gone, err := open(t, db).Defaults(t.Context())
		require.NoError(t, err)
		require.Zero(t, gone.TargetInstanceID, "a save with a target that no longer exists keeps no target")
	})
}

func TestTheTransferDefaultsRefuseAChoiceThatATransferCannotUsePostgresIntegration(t *testing.T) {
	t.Parallel()

	engines(t, func(t *testing.T, db *database.DB) {
		store := open(t, db)
		for name, edit := range map[string]func(d *transfer.Defaults){
			"an unknown After":                     func(d *transfer.Defaults) { d.After = "keepEverything" },
			"an unknown way":                       func(d *transfer.Defaults) { d.Way = "ftp" },
			"no way":                               func(d *transfer.Defaults) { d.Way = "" },
			"a category that leaves the save path": func(d *transfer.Defaults) { d.Placement.Category = transfer.Given("tv/../..") },
		} {
			invalid := transfer.FactoryDefaults()
			edit(&invalid)
			require.ErrorIs(t, store.SaveDefaults(t.Context(), invalid), transfer.ErrInvalidDefaults, name)
		}
		kept, err := store.Defaults(t.Context())
		require.NoError(t, err)
		require.Equal(t, transfer.FactoryDefaults(), kept)
	})
}
