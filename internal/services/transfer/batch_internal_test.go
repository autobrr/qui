// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"errors"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestASkipNamesTheReasonOfTheTickedTorrent(t *testing.T) {
	incomplete := &RefusalError{Reason: "Only complete torrents can move, and Abc is not complete.", err: errIncomplete}
	moving := &RefusalError{Reason: "qBittorrent is moving Abc.", err: ErrMoving}
	crossSeed := refuse("%s shares the files of this torrent: %w", "Abc", incomplete)
	for _, tc := range []struct {
		name string
		err  error
		want Skip
	}{
		{"held", fmt.Errorf("claim: %w", ErrClaimed), Skip{Kind: SkipHeld, Reason: reasonHeld}},
		{"incomplete", incomplete, Skip{Kind: SkipIncomplete, Reason: reasonNotReady}},
		{"moving", moving, Skip{Kind: SkipMoving, Reason: reasonMoving}},
		{"a cross-seed that is not complete", crossSeed, Skip{Kind: SkipRefused, Reason: crossSeed.Error()}},
		{"failed", errors.New("read the file list"), Skip{Kind: SkipFailed, Reason: "read the file list"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, skipOf(tc.err))
		})
	}
}

func TestABatchCountsTheRefusalsPastTheFifthTextAsOther(t *testing.T) {
	b := &batch{}
	b.skipped(Skip{Kind: SkipRefused, Reason: "refusal 0"})
	b.skipped(Skip{Kind: SkipHeld, Reason: reasonHeld})
	b.skipped(Skip{Kind: SkipIncomplete, Reason: reasonNotReady})
	b.skipped(Skip{Kind: SkipMoving, Reason: reasonMoving})
	for i := 1; i < 7; i++ {
		if i == 2 {
			b.skipped(Skip{Kind: SkipFailed, Reason: "failure 2"})
			continue
		}
		b.skipped(Skip{Kind: SkipRefused, Reason: fmt.Sprintf("refusal %d", i)})
	}
	b.skipped(Skip{Kind: SkipRefused, Reason: "refusal 0"})
	b.skipped(Skip{Kind: SkipFailed, Reason: "failure 7"})
	b.skipped(Skip{Kind: SkipHeld, Reason: reasonHeld})

	state := b.snapshot()
	require.Equal(t, 13, state.Planned)
	require.Equal(t, []Skip{
		{Kind: SkipRefused, Reason: "refusal 0", Torrents: 2},
		{Kind: SkipHeld, Reason: reasonHeld, Torrents: 2},
		{Kind: SkipIncomplete, Reason: reasonNotReady, Torrents: 1},
		{Kind: SkipMoving, Reason: reasonMoving, Torrents: 1},
		{Kind: SkipRefused, Reason: "refusal 1", Torrents: 1},
		{Kind: SkipFailed, Reason: "failure 2", Torrents: 1},
		{Kind: SkipRefused, Reason: "refusal 3", Torrents: 1},
		{Kind: SkipRefused, Reason: "refusal 4", Torrents: 1},
		{Kind: SkipOther, Torrents: 3},
	}, state.Skipped)
}
