// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestARuleTransferThatWaitedLeavesItsOwnCrossSeedThatBecameAHardlinkedCopy(t *testing.T) {
	q := newQueuedRigOn(t, onDisk, onDisk)
	q.connect()
	s := newShow(t, showName)
	q.seed(s)
	data, crossSeed := crossSeedOf(t, s)
	q.src.Seed(data, q.srcPath())
	req := q.request(s)
	req.StartedBy, req.RuleID = transfer.StartedByRule, new(7)
	req.Options.ForcedWay = transfer.WayBitTorrent
	req.Options.After = transfer.AfterKeepSeeding
	id := q.start(req)
	require.ElementsMatch(t, []string{s.hash, crossSeed}, memberHashes(q.get(id)))
	links := filepath.Join(q.srcDir, "links", showName)
	require.NoError(t, os.MkdirAll(links, 0o755))
	for name := range s.files {
		require.NoError(t, os.Link(filepath.Join(q.srcDir, showName, name), filepath.Join(links, name)))
	}
	q.src.Edit(crossSeed, func(t *qbtstub.Torrent) { t.SavePath = q.srcPath("links") })

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{s.hash}, memberHashes(record))
	require.True(t, q.src.Has(crossSeed))
}

func TestATransferThatWaitedHoldsEachCrossSeedThatStaysByChoice(t *testing.T) {
	q := newQueuedRig(t)
	pack := newPack(t)
	q.seed(pack)
	before := q.seedEpisodeOf(pack, episode1)
	req := q.request(pack)
	req.LeaveCrossSeeds = true
	id := q.start(req)
	arrived := q.seedEpisodeOf(pack, episode2)
	claimed := func() bool {
		return q.store.IsClaimed(q.source.ID, mustParse(t, before)) && q.store.IsClaimed(q.source.ID, mustParse(t, arrived))
	}
	q.claimed.Store(&claimed)

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{pack.hash}, memberHashes(record))
	require.Equal(t, 2, strings.Count(logOf(record), `1 cross-seed stays on seedbox, because "Move its cross-seeds too" is off. It reads these files at the same path`))
	require.NotContains(t, logOf(record), replanned)
	require.True(t, q.held.Load(), "no other Transfer takes either cross-seed while this one runs")
	require.Equal(t, 4, q.src.Calls("torrents/export"), "each of the two Transfers exports its torrent once at its start and once when it runs")
	require.True(t, q.src.Has(before))
	require.True(t, q.src.Has(arrived))
}

func TestANewCrossSeedThatAnotherTransferTakesWhileQuiPlansStays(t *testing.T) {
	q := newQueuedRig(t)
	pack := newPack(t)
	q.seed(pack)
	id := q.start(q.request(pack))
	arrival := q.seedEpisodeOf(pack, episode2)
	exports := q.src.Calls("torrents/export")
	var once sync.Once
	q.dst.OnSync = func() {
		if q.src.Calls("torrents/export") == exports+2 {
			once.Do(func() { q.hold(arrival) })
		}
	}

	record := q.ran(id)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, []string{pack.hash}, memberHashes(record))
	require.Contains(t, logOf(record), replanned+": the cross-seed "+episode2+" arrived.")
	require.Contains(t, logOf(record), "The new cross-seed "+episode2+" stays on seedbox. Another Transfer holds the torrent.")
	require.True(t, q.src.Has(arrival))
}
