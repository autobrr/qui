// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"path"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func (q *queued) queueBatch(hash string) int64 {
	q.t.Helper()
	req := q.batch(hash)
	req.Placement = fromSource
	started, err := q.svc.StartBatch(q.t.Context(), req)
	require.NoError(q.t, err)
	require.Eventually(q.t, func() bool {
		i := slices.IndexFunc(q.svc.Batches(), func(b transfer.Batch) bool { return b.ID == started.ID })
		return i >= 0 && !q.svc.Batches()[i].Running
	}, 5*time.Second, time.Millisecond)
	rows := q.transfers()
	return slices.MaxFunc(rows, func(a, b transfer.Row) int { return int(a.ID - b.ID) }).ID
}

func (q *queued) seedOldCrossSeedPair(s show) string {
	q.t.Helper()
	crossSeed, crossSeedHash := crossSeedOf(q.t, s)
	q.src.Seed(crossSeed, q.srcPath())
	q.categoryAndTags(s.hash, "tv")
	q.categoryAndTags(crossSeedHash, "cross-seed/tv")
	q.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.AddedOn = 100 })
	q.src.Edit(crossSeedHash, func(t *qbtstub.Torrent) { t.AddedOn = 200 })
	return crossSeedHash
}

func TestAQueuedBatchTransferRunsWhenTheOlderCrossSeedThatNamedItsFolderLeft(t *testing.T) {
	q := newQueuedRig(t)
	s := newShow(t, showName)
	q.seed(s)
	crossSeedHash := q.seedOldCrossSeedPair(s)
	id := q.queueBatch(crossSeedHash)
	require.Len(t, q.get(id).Members, 2)
	q.src.DeleteElsewhereKeepFiles(s.hash)

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{crossSeedHash}, memberHashes(record))
}

func TestAQueuedBatchTransferThatPlansAgainKeepsTheFolderOfTheOldestTorrent(t *testing.T) {
	q := newQueuedRig(t)
	s := newShow(t, showName)
	q.seed(s)
	crossSeedHash := q.seedOldCrossSeedPair(s)
	id := q.queueBatch(crossSeedHash)
	require.Len(t, q.get(id).Members, 2)
	older, olderHash := qbtstub.NewContentTorrent(t, showName, 64,
		qbtstub.ContentFile{Path: "Show.S01E01.mkv", Data: s.files["Show.S01E01.mkv"]},
		qbtstub.ContentFile{Path: "Show.S01E02.mkv", Data: s.files["Show.S01E02.mkv"]})
	q.src.Seed(older, q.srcPath())
	q.categoryAndTags(olderHash, "older/tv")
	q.src.Edit(olderHash, func(t *qbtstub.Torrent) { t.AddedOn = 50 })

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Len(t, record.Members, 3)
	require.Equal(t, contents(s, path.Join("older/tv", showName)), q.tree(q.dstDir))
}
