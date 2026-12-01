// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"errors"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent/prefcatalog"
	"github.com/autobrr/qui/pkg/infohash"
)

type preferencesRig struct {
	*triggerRig
	holds *fakeHolds
	ender *fakeShareEnder
}

func newPreferencesRig(t *testing.T, autoTMM, held bool) preferencesRig {
	t.Helper()
	r := newTriggerRig(t)
	managed, manual := r.perRelease(hashA, ""), r.perRelease(hashB, "")
	managed.AutoTMM = autoTMM
	r.add(managed, manual)
	holds := &fakeHolds{}
	if held {
		holds.held = map[infohash.Hash]HoldOwner{mustParseHash(t, hashA): NewHoldOwner("transfer", 1)}
	}
	ender := &fakeShareEnder{active: true, stub: r.stub, endpoint: "app/setPreferences"}
	r.sm.SetHolds(holds)
	r.sm.SetShareEnder(ender)
	return preferencesRig{triggerRig: r, holds: holds, ender: ender}
}

func TestADefaultPathSaveIsRefusedWhileAHeldTorrentUsesAutoTMM(t *testing.T) {
	t.Parallel()
	for name, prefs := range map[string]func(r *triggerRig) map[string]any{
		"new save path": func(r *triggerRig) map[string]any {
			return map[string]any{"save_path": r.p("moved")}
		},
		"new download path": func(r *triggerRig) map[string]any {
			return map[string]any{"temp_path": r.p("moved-incomplete")}
		},
		"new save path beside another preference": func(r *triggerRig) map[string]any {
			return map[string]any{"save_path": r.p("moved"), "dht": false}
		},
		"new save path with relocation on": func(r *triggerRig) map[string]any {
			return map[string]any{"save_path": r.p("moved"), "save_path_changed_tmm_enabled": true}
		},
		"new save path with relocation off": func(r *triggerRig) map[string]any {
			return map[string]any{"save_path": r.p("moved"), "save_path_changed_tmm_enabled": false}
		},
		"current save path and new download path": func(r *triggerRig) map[string]any {
			return map[string]any{"save_path": r.p("torrents"), "temp_path": r.p("moved-incomplete")}
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newPreferencesRig(t, true, true)

			err := r.sm.SetAppPreferences(t.Context(), r.instanceID, prefs(r.triggerRig), userActor)

			heldErr, ok := errors.AsType[*HeldError](err)
			require.True(t, ok, "a new default path is refused while a held torrent uses Auto TMM, got %v", err)
			require.ErrorIs(t, err, errHeldForTest)
			require.Equal(t, []infohash.Hash{mustParseHash(t, hashA)}, heldErr.Hashes)
			require.Zero(t, r.stub.Writes("app/setPreferences"), "no preference of a refused request reaches qBittorrent")
			require.Empty(t, r.ender.ended, "a refused save ends no Share")

			owner := Actor{Kind: ActorUser, Owner: NewHoldOwner("transfer", 1)}
			require.NoError(t, r.sm.SetAppPreferences(t.Context(), r.instanceID, prefs(r.triggerRig), owner))
			require.Equal(t, 1, r.stub.Writes("app/setPreferences"), "the owner of the hold saves the path")
		})
	}
}

func TestADefaultPathSaveThatMovesNoHeldTorrentGoesThrough(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		autoTMM bool
		prefs   func(r *triggerRig) map[string]any
	}{
		"held torrent with Auto TMM off": {prefs: func(r *triggerRig) map[string]any {
			return map[string]any{"save_path": r.p("moved"), "temp_path": r.p("moved-incomplete")}
		}},
		"current values": {autoTMM: true, prefs: func(r *triggerRig) map[string]any {
			return map[string]any{"save_path": r.p("torrents"), "temp_path": r.p("torrents/incomplete"), "dht": false}
		}},
		"current values with a trailing separator": {autoTMM: true, prefs: func(r *triggerRig) map[string]any {
			return map[string]any{"save_path": r.p("torrents") + "/"}
		}},
		"neither path": {autoTMM: true, prefs: func(*triggerRig) map[string]any {
			return map[string]any{"dht": false, "save_path_changed_tmm_enabled": true}
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newPreferencesRig(t, tc.autoTMM, true)

			require.NoError(t, r.sm.SetAppPreferences(t.Context(), r.instanceID, tc.prefs(r.triggerRig), userActor))

			require.Equal(t, 1, r.stub.Writes("app/setPreferences"))
			require.Empty(t, r.ender.ended, "a save that moves no torrent ends no Share")
		})
	}
}

func TestANewDefaultPathEndsTheSharesOfAutoTMMTorrentsFirst(t *testing.T) {
	t.Parallel()
	for name, prefs := range map[string]map[string]any{
		"new save path":     {"save_path": "/elsewhere"},
		"new download path": {"temp_path": "/elsewhere-incomplete"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := newPreferencesRig(t, true, false)

			require.NoError(t, r.sm.SetAppPreferences(t.Context(), r.instanceID, prefs, userActor))

			require.Equal(t, 1, r.stub.Writes("app/setPreferences"))
			require.Equal(t, []endedShares{{hashes: []infohash.Hash{mustParseHash(t, hashA)}, change: TorrentChangeMove}}, r.ender.ended,
				"only the Share of the Auto TMM torrent ends, before qBittorrent gets the new path")
		})
	}
}

func TestADefaultPathSaveSendsNoExtraRequestWhenNothingIsHeldAndNoShareRuns(t *testing.T) {
	t.Parallel()
	requests := func(gated bool) int {
		r := newTriggerRig(t)
		managed := r.perRelease(hashA, "")
		managed.AutoTMM = true
		r.add(managed)
		if gated {
			r.sm.SetHolds(&fakeHolds{})
			r.sm.SetShareEnder(&fakeShareEnder{stub: r.stub})
		}
		before := r.stub.Requests()
		require.NoError(t, r.sm.SetAppPreferences(t.Context(), r.instanceID, map[string]any{"save_path": r.p("moved")}, userActor))
		return r.stub.Requests() - before
	}
	require.Equal(t, requests(false), requests(true))
}

func TestADefaultPathSaveIsRefusedWhenTheHoldCheckCannotReadTheTorrents(t *testing.T) {
	t.Parallel()
	r := newPreferencesRig(t, true, true)
	r.stub.FailSyncs = r.stub.Syncs() + 100

	err := r.sm.SetAppPreferences(t.Context(), r.instanceID, map[string]any{"save_path": r.p("moved")}, userActor)

	_, ok := errors.AsType[*HoldCheckError](err)
	require.True(t, ok, "a failed check refuses the save, got %v", err)
	require.Zero(t, r.stub.Writes("app/setPreferences"))
}

func TestARejectedDefaultPathSaveLeavesTheShareRunning(t *testing.T) {
	t.Parallel()
	r := newPreferencesRig(t, true, false)

	err := r.sm.SetAppPreferences(t.Context(), r.instanceID, map[string]any{"save_path": r.p("moved"), "not_a_preference": 1}, userActor)

	require.ErrorIs(t, err, prefcatalog.ErrInvalidPatch)
	require.Empty(t, r.ender.ended, "a save that qui rejects ends no Share")
	require.Zero(t, r.stub.Writes("app/setPreferences"))
}

func TestADefaultPathSaveIsRefusedWhenThePreferencesCannotBeRead(t *testing.T) {
	t.Parallel()
	r := newPreferencesRig(t, true, false)
	r.stub.PreferencesStatus = http.StatusInternalServerError

	err := r.sm.SetAppPreferences(t.Context(), r.instanceID, map[string]any{"save_path": r.p("torrents")}, userActor)

	_, ok := errors.AsType[*HoldCheckError](err)
	require.True(t, ok, "a save qui cannot compare with the current paths is refused, got %v", err)
	require.Empty(t, r.ender.ended, "a save that may change nothing ends no Share")
	require.Zero(t, r.stub.Writes("app/setPreferences"))
}

func TestADefaultPathSaveIsRefusedWhenAShareRunsAndTheTorrentsCannotBeRead(t *testing.T) {
	t.Parallel()
	r := newPreferencesRig(t, true, false)
	r.stub.FailSyncs = r.stub.Syncs() + 100

	err := r.sm.SetAppPreferences(t.Context(), r.instanceID, map[string]any{"save_path": r.p("moved")}, userActor)

	_, ok := errors.AsType[*HoldCheckError](err)
	require.True(t, ok, "a save that may move a shared torrent qui cannot see is refused, got %v", err)
	require.Empty(t, r.ender.ended, "a refused save ends no Share")
	require.Zero(t, r.stub.Writes("app/setPreferences"))
}
