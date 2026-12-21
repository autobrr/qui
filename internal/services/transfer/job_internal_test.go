// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
)

type stopOnReadDir struct {
	fsops.Backend
	cancel context.CancelFunc
}

func (b stopOnReadDir) ReadDir(ctx context.Context, _ string) ([]fsops.DirEntry, error) {
	b.cancel()
	return nil, ctx.Err()
}

func TestCleanupTimeoutReleasesTheTorrent(t *testing.T) {
	for _, state := range []State{StateCancelled, StateFailed} {
		t.Run(string(state), func(t *testing.T) {
			checkCleanupTimeout(t, state)
		})
	}
}

func checkCleanupTimeout(t *testing.T, state State) {
	t.Helper()
	db := testdb.NewMigratedSQLite(t, "transfer-cleanup")
	store, err := NewStore(t.Context(), db)
	require.NoError(t, err)
	hash, err := infohash.Parse("abcdef0123456789abcdef0123456789abcdef01")
	require.NoError(t, err)
	record := &Record{
		Kind: KindTransfer, State: state, SourceInstanceID: 1, TargetInstanceID: 2,
		Members: []Member{{Hash: hash, TargetInstanceID: 2}},
		Steps:   []Step{{Name: stepPrepare}, {Name: stepCleanUp}},
	}
	require.NoError(t, store.Create(t.Context(), record))
	require.True(t, store.IsClaimed(1, hash))

	svc := &Service{deps: Deps{Store: store, Now: time.Now}}
	j := svc.newJob(record)
	j.target = &models.Instance{ID: 2, SSHHost: "target.test", SSHKeyEncrypted: "key", SSHHostKeyEncrypted: "pin"}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	files := local.NewBackend()
	j.dstFiles = stopOnReadDir{Backend: files, cancel: cancel}
	j.rootDir, j.rootPaths = t.TempDir(), files.Paths()
	j.root, err = files.OpenRoot(ctx, j.rootDir)
	require.NoError(t, err)
	defer j.release()
	j.parts = []*part{}
	j.files = []*groupFile{{rel: "one.mkv"}, {rel: "two.mkv"}}
	j.finishCleanup(ctx)

	reopened, err := NewStore(t.Context(), db)
	require.NoError(t, err)
	saved, err := reopened.Get(t.Context(), record.ID)
	require.NoError(t, err)
	require.Equal(t, state, saved.State)
	require.False(t, saved.FinishedAt.IsZero())
	require.False(t, store.IsClaimed(1, hash))
	require.False(t, reopened.IsClaimed(1, hash))
	require.Len(t, saved.Log, 1)
	require.Contains(t, saved.Log[0].Message, "timed out")
}
