// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestACrossSeedMovedToThePathWhileTheTransferWaitsGetsNoEntry(t *testing.T) {
	q := newQueuedRigOn(t, onDisk, overSFTP)
	s := newShow(t, showName)
	q.seed(s)
	_, crossSeed := q.seedHardlinkedCrossSeed(s)
	req := q.request(s)
	req.LeaveCrossSeeds = true
	req.Options.After = transfer.AfterKeepSeeding
	id := q.start(req)
	q.src.Edit(crossSeed, func(t *qbtstub.Torrent) { t.SavePath = q.srcPath() })

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Empty(t, q.store.LeftCrossSeeds(q.source.ID, mustParse(t, crossSeed)))
}
