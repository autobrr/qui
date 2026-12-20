// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
)

func TestCancelReleasesTheTorrentWhenCleanupTimesOut(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "transfer-cleanup")
	store, err := NewStore(t.Context(), db)
	require.NoError(t, err)
	hash, err := infohash.Parse("abcdef0123456789abcdef0123456789abcdef01")
	require.NoError(t, err)
	record := &Record{
		Kind: KindTransfer, State: StateCancelled, SourceInstanceID: 1, TargetInstanceID: 2,
		Members: []Member{{Hash: hash, TargetInstanceID: 2}},
		Steps:   []Step{{Name: stepPrepare}, {Name: stepCleanUp}},
	}
	require.NoError(t, store.Create(t.Context(), record))
	require.True(t, store.IsClaimed(1, hash))

	svc := &Service{deps: Deps{Store: store, Now: time.Now}}
	expired, cancel := context.WithDeadline(t.Context(), time.Time{})
	defer cancel()
	require.NoError(t, svc.newJob(record).finishCleanup(expired))

	reopened, err := NewStore(t.Context(), db)
	require.NoError(t, err)
	saved, err := reopened.Get(t.Context(), record.ID)
	require.NoError(t, err)
	require.Equal(t, StateCancelled, saved.State)
	require.False(t, saved.FinishedAt.IsZero())
	require.False(t, store.IsClaimed(1, hash))
	require.False(t, reopened.IsClaimed(1, hash))
	require.NotEmpty(t, saved.Log)
	require.Contains(t, saved.Log[len(saved.Log)-1].Message, "timed out")
}
