// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/transfer"
)

func TestATransferThatStartsDuringAMoveReadsTheNewFolder(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	var move sync.Once
	r.dst.OnSync = func() {
		if r.src.Calls("torrents/export") == 0 {
			return
		}
		move.Do(func() {
			require.NoError(t, r.sync.SetLocation(t.Context(), r.source.ID, []string{s.hash}, r.srcPath("moved"),
				qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
		})
	}

	record := r.run(r.request(s))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, r.srcPath("moved"), record.Members[0].SourceSavePath)
}
