// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
)

func TestASkipRecheckRefusalHoldsThePackOnTheInstanceThatRefused(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name    string
		outcome packoutcome.Outcome
		then    func(t *testing.T, r *cooldownRig, pack []byte)
	}{
		{name: "an incomplete pack waits", outcome: packoutcome.NeedsRecheck},
		{name: "a pack with a Fix tag waits", outcome: packoutcome.NeedsRecheckFixTag},
		{name: "turning Skip recheck off ends the wait", outcome: packoutcome.NeedsRecheck, then: func(t *testing.T, r *cooldownRig, pack []byte) {
			r.settings.SkipRecheck = false
			r.rss(t, cooldownPack, pack, "")
			require.Equal(t, 2, r.tries(), "the next RSS run asks the season pack add again")
		}},
		{name: "the wait ends after 12 hours", outcome: packoutcome.NeedsRecheck, then: func(t *testing.T, r *cooldownRig, pack []byte) {
			r.age(t, 12*time.Hour+time.Minute)
			r.rss(t, cooldownPack, pack, "")
			require.Equal(t, 2, r.tries())
		}},
		{name: "the wait ends once more episodes are usable", outcome: packoutcome.NeedsRecheck, then: func(t *testing.T, r *cooldownRig, pack []byte) {
			r.hold("Harbor.Lights.S02E04.1080p.WEB.DDP5.1.H264-LUMA")
			r.rss(t, cooldownPack, pack, "")
			require.Equal(t, 2, r.tries())
		}},
		{name: "a Library Scan of another instance asks the season pack add", outcome: packoutcome.NeedsRecheck, then: func(t *testing.T, r *cooldownRig, pack []byte) {
			other := cloneFakeInstance(r.instance)
			other.ID, other.Name = 2, "second"
			r.svc.instanceStore.(*fakeInstanceStore).instances[other.ID] = other
			held := r.holdOn(other, "Harbor.Lights.S02E05.1080p.WEB.DDP5.1.H264-LUMA")
			r.sourceSearchOn(t, triggerSeededSearch, other.ID, held[0], cooldownPack, pack)
			require.Equal(t, 2, r.tries(), "a refusal on the first instance does not hold the pack on the second")
		}},
		{name: "a later refusal on another instance keeps the pack waiting", outcome: packoutcome.NeedsRecheck, then: func(t *testing.T, r *cooldownRig, pack []byte) {
			other := cloneFakeInstance(r.instance)
			other.ID, other.Name = 2, "second"
			r.svc.instanceStore.(*fakeInstanceStore).instances[other.ID] = other
			r.settings.TargetInstanceIDs = append(r.settings.TargetInstanceIDs, other.ID)
			r.holdOn(other, "Harbor.Lights.S02E06.1080p.WEB.DDP5.1.H264-LUMA", "Harbor.Lights.S02E07.1080p.WEB.DDP5.1.H264-LUMA")
			r.mu.Lock()
			r.outcome = seasonPackApplyResult{outcome: packoutcome.NeedsRecheck, instanceID: other.ID}
			r.mu.Unlock()
			r.rss(t, cooldownPack, pack, "")
			require.Equal(t, 2, r.tries(), "the second instance holds more episodes than the first refusal counted")

			requireWaitedOut(t, r.rss(t, cooldownPack, pack, ""), cooldownPack)
			require.Equal(t, 2, r.tries(), "the hold with the most episodes counts")
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			r := newCooldownRig(t)
			r.settings.SkipRecheck = true
			r.failWith(seasonPackApplyResult{outcome: tt.outcome})
			pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)

			r.rss(t, cooldownPack, pack, "")
			require.Equal(t, 1, r.tries(), "the first RSS run tries the pack")
			out := r.rss(t, cooldownPack, pack, "")
			require.Equal(t, 1, r.tries(), "the second RSS run waits and does not ask the season pack add again")
			requireWaitedOut(t, out, cooldownPack)

			if tt.then != nil {
				tt.then(t, r, pack)
			}
		})
	}
}
