// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/base64"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/packoutcome"
	"github.com/autobrr/qui/internal/testutil/logbudget"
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
			held := r.holdOn(r.addInstance(2), "Harbor.Lights.S02E05.1080p.WEB.DDP5.1.H264-LUMA")
			r.sourceSearchOn(t, triggerSeededSearch, 2, held[0], cooldownPack, pack)
			require.Equal(t, 2, r.tries(), "a refusal on the first instance does not hold the pack on the second")
		}},
		{name: "an RSS run adds to the instance that did not refuse, and waits once both refused", outcome: packoutcome.NeedsRecheck, then: func(t *testing.T, r *cooldownRig, pack []byte) {
			r.holdOn(r.addInstance(2), "Harbor.Lights.S02E06.1080p.WEB.DDP5.1.H264-LUMA")
			r.settings.TargetInstanceIDs = []int{r.instance.ID, 2}
			r.add.script = func(_ context.Context, req seasonPackRequest) (*seasonPackApplyResult, error) {
				return &seasonPackApplyResult{outcome: packoutcome.NeedsRecheck, instanceID: req.instanceIDs[len(req.instanceIDs)-1]}, nil
			}
			r.rss(t, cooldownPack, pack, "")
			require.Equal(t, 2, r.tries(), "the second instance has no hold")
			require.Equal(t, []int{2}, r.add.Requests()[1].instanceIDs, "the held instance is left out of the add")

			requireWaitedOut(t, r.rss(t, cooldownPack, pack, ""), cooldownPack)
			require.Equal(t, 2, r.tries(), "every instance that the run adds to is held")
		}},
		{name: "a failure on the instance that is not held saves only the episodes of that instance", outcome: packoutcome.NeedsRecheck, then: func(t *testing.T, r *cooldownRig, pack []byte) {
			r.holdOn(r.addInstance(2), "Amber.Quay.S01E01.1080p.WEB.H264-GRP9")
			r.settings.TargetInstanceIDs = []int{r.instance.ID, 2}
			r.add.script = func(_ context.Context, req seasonPackRequest) (*seasonPackApplyResult, error) {
				return &seasonPackApplyResult{outcome: packoutcome.TooFewUsableEpisodes, instanceID: req.instanceIDs[len(req.instanceIDs)-1]}, nil
			}
			r.rss(t, cooldownPack, pack, "")
			require.Equal(t, []int{2}, r.add.Requests()[1].instanceIDs)

			r.settings.SkipRecheck = false
			r.rss(t, cooldownPack, pack, "")
			require.Equal(t, 3, r.tries(), "the release cooldown of the second instance counts none of the episodes of the held first instance")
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

func TestASkipRecheckHoldEndsWhenTheRefusingInstanceHoldsMoreEpisodes(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	r.settings.SkipRecheck = true
	r.holdOn(r.addInstance(2),
		"Harbor.Lights.S02E05.1080p.WEB.DDP5.1.H264-LUMA",
		"Harbor.Lights.S02E06.1080p.WEB.DDP5.1.H264-LUMA",
		"Harbor.Lights.S02E07.1080p.WEB.DDP5.1.H264-LUMA")
	r.settings.TargetInstanceIDs = []int{r.instance.ID, 2}
	r.failWith(seasonPackApplyResult{outcome: packoutcome.NeedsRecheck})
	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)

	r.rss(t, cooldownPack, pack, "")
	require.Equal(t, 1, r.tries(), "the first instance refuses while the second holds more episodes")

	r.hold("Harbor.Lights.S02E04.1080p.WEB.DDP5.1.H264-LUMA", "Harbor.Lights.S02E05.1080p.WEB.DDP5.1.H264-LUMA")
	r.sourceSearch(t, triggerSeededSearch, cooldownPack, pack)
	require.Equal(t, 2, r.tries(), "new episodes on the refusing instance end its hold")
}

func TestRSS_ASecondInstanceWithTooFewEpisodesWaitsWhileSkipRecheckHoldsTheFirst(t *testing.T) {
	t.Parallel()
	threeEpisodes := []string{"Harbor.Lights.S02E06.1080p.WEB.DDP5.1.H264-LUMA", "Harbor.Lights.S02E07.1080p.WEB.DDP5.1.H264-LUMA", "Harbor.Lights.S02E08.1080p.WEB.DDP5.1.H264-LUMA"}
	fiveEpisodes := append(slices.Clone(threeEpisodes), "Harbor.Lights.S02E09.1080p.WEB.DDP5.1.H264-LUMA", "Harbor.Lights.S02E10.1080p.WEB.DDP5.1.H264-LUMA")
	turnSkipRecheckOff := func(r *cooldownRig, _ *models.Instance) { r.settings.SkipRecheck = false }
	holdMoreOnFirst := func(r *cooldownRig, _ *models.Instance) {
		r.hold("Harbor.Lights.S02E06.1080p.WEB.DDP5.1.H264-LUMA")
	}
	tests := []struct {
		name         string
		secondHolds  []string
		change       func(r *cooldownRig, second *models.Instance)
		wantTargeted []int
	}{
		{name: "the pack waits while nothing changes"},
		{name: "the pack waits while the second counts as many episodes as the first", secondHolds: threeEpisodes},
		{name: "a new episode on the second instance ends the wait while the first still holds more", change: func(r *cooldownRig, second *models.Instance) {
			r.holdOn(second, "Harbor.Lights.S02E07.1080p.WEB.DDP5.1.H264-LUMA")
		}, wantTargeted: []int{2}},
		{name: "a new episode on the first instance brings it back into the add", change: holdMoreOnFirst, wantTargeted: []int{1, 2}},
		{name: "a new episode on the first instance brings it back when the second counts more", secondHolds: fiveEpisodes, change: holdMoreOnFirst, wantTargeted: []int{1, 2}},
		{name: "turning Skip recheck off brings the first instance back into the add", change: turnSkipRecheckOff, wantTargeted: []int{1, 2}},
		{name: "turning Skip recheck off brings the first instance back when the second counts as many", secondHolds: threeEpisodes, change: turnSkipRecheckOff, wantTargeted: []int{1, 2}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			r, second, pack := newRigHeldOnTheFirstOfTwo(t, tt.secondHolds...)
			if tt.change != nil {
				tt.change(r, second)
			}
			out := r.rss(t, cooldownPack, pack, "")
			if tt.wantTargeted == nil {
				require.Len(t, r.targeted(), 2, "the third RSS run does not ask the season pack add again")
				requireWaitedOut(t, out, cooldownPack)
				return
			}
			require.Len(t, r.targeted(), 3, "the third RSS run asks the season pack add again")
			require.Equal(t, tt.wantTargeted, r.targeted()[2])
		})
	}
}

func TestRSS_AnInstanceThatReturnsAndFailsIsTriedOnce(t *testing.T) {
	t.Parallel()
	r, second, pack := newRigHeldOnTheFirstOfTwo(t)
	r.settings.SkipRecheck = false
	r.add.script = func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		return &seasonPackApplyResult{outcome: packoutcome.TooFewUsableEpisodes, instanceID: second.ID}, nil
	}

	r.rss(t, cooldownPack, pack, "")
	require.Len(t, r.targeted(), 3, "the first instance is back in the add")
	requireWaitedOut(t, r.rss(t, cooldownPack, pack, ""), cooldownPack)
	require.Len(t, r.targeted(), 3, "the release cooldown covers the first instance after it failed too")
}

func TestRSS_AFailedAutobrrApplyLeavesTheSkipRecheckHold(t *testing.T) {
	t.Parallel()
	r, second, pack := newRigHeldOnTheFirstOfTwo(t)
	r.add.script = func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		return &seasonPackApplyResult{outcome: packoutcome.TooFewUsableEpisodes, instanceID: second.ID}, nil
	}
	_, err := r.svc.AutobrrApply(t.Context(), &AutobrrApplyRequest{TorrentData: base64.StdEncoding.EncodeToString(pack), InstanceIDs: r.settings.TargetInstanceIDs})
	require.NoError(t, err)
	require.Len(t, r.targeted(), 3, "autobrr's apply does not wait")

	r.holdOn(second, "Harbor.Lights.S02E07.1080p.WEB.DDP5.1.H264-LUMA", "Harbor.Lights.S02E08.1080p.WEB.DDP5.1.H264-LUMA",
		"Harbor.Lights.S02E09.1080p.WEB.DDP5.1.H264-LUMA", "Harbor.Lights.S02E10.1080p.WEB.DDP5.1.H264-LUMA")
	r.rss(t, cooldownPack, pack, "")
	require.Len(t, r.targeted(), 4, "more episodes on the second instance end the release cooldown")
	require.Equal(t, []int{2}, r.targeted()[3], "Skip recheck still holds the first instance")
}

func TestRSS_WarnsAndRetriesWhenEndingTheSkipRecheckHoldFails(t *testing.T) {
	r, second, pack := newRigHeldOnTheFirstOfTwo(t)
	r.settings.SkipRecheck = false
	r.add.script = func(context.Context, seasonPackRequest) (*seasonPackApplyResult, error) {
		return &seasonPackApplyResult{outcome: packoutcome.TooFewUsableEpisodes, instanceID: second.ID}, nil
	}
	_, err := r.db.ExecContext(t.Context(), `CREATE TRIGGER refuse_delete BEFORE DELETE ON cross_seed_season_pack_cooldowns
		BEGIN SELECT RAISE(ABORT, 'cooldown delete refused'); END`)
	require.NoError(t, err)

	attempt := func() logbudget.Lines {
		return logbudget.CountWhere(t, func(line string) bool {
			return strings.Contains(line, `"level":"warn"`) && strings.Contains(line, cooldownPack) && strings.Contains(line, "cooldown delete refused")
		}, func() { r.rss(t, cooldownPack, pack, "") })
	}
	require.NotEmpty(t, attempt(), "the warning names the pack and the failed delete")

	_, err = r.db.ExecContext(t.Context(), "DROP TRIGGER refuse_delete")
	require.NoError(t, err)
	r.rss(t, cooldownPack, pack, "")
	require.Len(t, r.targeted(), 4, "the hold that did not end lets the next RSS run try again")
	requireWaitedOut(t, r.rss(t, cooldownPack, pack, ""), cooldownPack)
}

func TestRSS_ASkipRecheckRefusalEndsAnEarlierReleaseCooldown(t *testing.T) {
	t.Parallel()
	r := newCooldownRig(t)
	r.settings.SkipRecheck = true
	r.hold("Harbor.Lights.S02E04.1080p.WEB.DDP5.1.H264-LUMA", "Harbor.Lights.S02E05.1080p.WEB.DDP5.1.H264-LUMA")
	second := r.addInstance(2)
	r.settings.TargetInstanceIDs = []int{r.instance.ID, second.ID}
	pack := cooldownPackTorrent(t, cooldownPack, cooldownPiece)
	r.rss(t, cooldownPack, pack, "")
	r.failOnSecondAndRefuseOnFirst(second)

	r.hold("Harbor.Lights.S02E06.1080p.WEB.DDP5.1.H264-LUMA")
	r.rss(t, cooldownPack, pack, "")
	r.rss(t, cooldownPack, pack, "")
	r.holdOn(second, "Harbor.Lights.S02E07.1080p.WEB.DDP5.1.H264-LUMA")
	r.rss(t, cooldownPack, pack, "")
	require.Equal(t, [][]int{{1, 2}, {1, 2}, {2}, {2}}, r.targeted(), "the count of the first instance does not hide the new episode on the second")
	requireWaitedOut(t, r.rss(t, cooldownPack, pack, ""), cooldownPack)
}

func (r *cooldownRig) failOnSecondAndRefuseOnFirst(second *models.Instance) {
	r.add.script = func(_ context.Context, req seasonPackRequest) (*seasonPackApplyResult, error) {
		if slices.Contains(req.instanceIDs, r.instance.ID) {
			return &seasonPackApplyResult{outcome: packoutcome.NeedsRecheck, instanceID: r.instance.ID}, nil
		}
		return &seasonPackApplyResult{outcome: packoutcome.TooFewUsableEpisodes, instanceID: second.ID}, nil
	}
}

func newRigHeldOnTheFirstOfTwo(t *testing.T, secondHolds ...string) (r *cooldownRig, second *models.Instance, pack []byte) {
	t.Helper()
	r = newCooldownRig(t)
	r.settings.SkipRecheck = true
	r.hold("Harbor.Lights.S02E04.1080p.WEB.DDP5.1.H264-LUMA", "Harbor.Lights.S02E05.1080p.WEB.DDP5.1.H264-LUMA")
	second = r.addInstance(2)
	r.holdOn(second, append([]string{"Amber.Quay.S01E01.1080p.WEB.H264-GRP9"}, secondHolds...)...)
	r.settings.TargetInstanceIDs = []int{r.instance.ID, second.ID}
	r.failOnSecondAndRefuseOnFirst(second)
	pack = cooldownPackTorrent(t, cooldownPack, cooldownPiece)

	r.rss(t, cooldownPack, pack, "")
	r.rss(t, cooldownPack, pack, "")
	require.Equal(t, [][]int{{r.instance.ID, second.ID}, {second.ID}}, r.targeted(), "the first RSS run is refused, and the second leaves the held instance out")
	return r, second, pack
}

func (r *cooldownRig) targeted() [][]int {
	requests := r.add.Requests()
	targeted := make([][]int, 0, len(requests))
	for _, req := range requests {
		targeted = append(targeted, req.instanceIDs)
	}
	return targeted
}

func (r *cooldownRig) addInstance(id int) *models.Instance {
	instance := cloneFakeInstance(r.instance)
	instance.ID, instance.Name = id, fmt.Sprintf("instance-%d", id)
	r.svc.instanceStore.(*fakeInstanceStore).instances[id] = instance
	return instance
}
