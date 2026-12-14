// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/metainfo"
	mkbrr "github.com/autobrr/mkbrr/torrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestFewestCreatorLengths(t *testing.T) {
	type site struct{ own, low, high uint }
	for name, tc := range map[string]struct {
		sites    []site
		reusable []uint
		want     []uint
	}{
		"one length that no site prefers": {sites: []site{{15, 14, 18}, {20, 17, 24}, {20, 17, 24}}, want: []uint{18, 18, 18}},
		"tie takes longer pieces":         {sites: []site{{16, 14, 27}, {20, 14, 27}}, want: []uint{20, 20}},
		"two lengths when none fits all":  {sites: []site{{15, 14, 16}, {18, 15, 20}, {24, 19, 27}}, want: []uint{16, 16, 24}},
		"existing torrent breaks a tie":   {sites: []site{{16, 14, 24}, {16, 14, 24}}, reusable: []uint{22}, want: []uint{22, 22}},
		"existing torrents need no read":  {sites: []site{{16, 14, 20}, {18, 16, 24}}, reusable: []uint{14, 22}, want: []uint{14, 22}},
	} {
		t.Run(name, func(t *testing.T) {
			plans := make([]creatorPlan, len(tc.sites))
			for i := range tc.sites {
				plans[i].options.PieceLengthExp = &tc.sites[i].own
			}
			reusable := make(map[uint]metainfo.Info)
			for _, exp := range tc.reusable {
				reusable[exp] = metainfo.Info{}
			}
			fits := func(i int, exp uint) bool { return exp >= tc.sites[i].low && exp <= tc.sites[i].high }
			require.Equal(t, tc.want, fewestCreatorLengths(plans, reusable, fits))
		})
	}
}

const errWindowsPrivilegeNotHeld = syscall.Errno(1314)

func creatorSource(t *testing.T, size int64) string {
	t.Helper()
	root := filepath.Join(t.TempDir(), "Show.S01")
	for _, name := range []string{"notes.nfo", "e\u0301pisode.srt", "Thumbs.db", "Extras/Deep/clip.mkv", "@eaDir/meta.mkv", "empty.txt"} {
		path := filepath.Join(root, filepath.FromSlash(name))
		require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o700))
		var content []byte
		if name != "empty.txt" {
			content = []byte(name)
		}
		require.NoError(t, os.WriteFile(path, content, 0o600))
	}
	file, err := os.Create(filepath.Join(root, "video.mkv"))
	require.NoError(t, err)
	require.NoError(t, markSparse(file))
	require.NoError(t, file.Truncate(size))
	require.NoError(t, file.Close())
	target := filepath.Join(filepath.Dir(root), "linked.mkv")
	require.NoError(t, os.WriteFile(target, []byte("linked"), 0o600))
	if err := os.Symlink(target, filepath.Join(root, "link.mkv")); !errors.Is(err, errWindowsPrivilegeNotHeld) {
		require.NoError(t, err)
	}
	return root
}

func breakTempDir(t *testing.T) {
	t.Helper()
	missing := filepath.Join(t.TempDir(), "missing")
	t.Setenv("TMP", missing)
	t.Setenv("TMPDIR", missing)
	_, err := os.CreateTemp("", "")
	require.Error(t, err)
}

func TestCreatorPlansMatchPlansOfTheSource(t *testing.T) {
	trackers := []string{
		"https://tracker.example.invalid/announce", "https://anthelion.me", "https://hdbits.org",
		"https://gazellegames.net", "https://portugas.org", "https://passthepopcorn.me",
	}
	other := "OTHER"
	targets := make([]CreatorTracker, len(trackers))
	for i, url := range trackers {
		targets[i].AnnounceURL = url
	}
	targets[2].Source = &other
	params := map[string]CreatorParams{
		"shared":     {TorrentCreationParams: qbt.TorrentCreationParams{Trackers: trackers, Source: "SAME", Comment: "note", URLSeeds: []string{"https://seed.example/"}}},
		"individual": {TrackerTargets: targets, TrackerMode: "individual"},
		"explicit":   {TorrentCreationParams: qbt.TorrentCreationParams{Trackers: trackers, PieceSize: 1 << 20}},
		"maximum":    {TorrentCreationParams: qbt.TorrentCreationParams{Trackers: trackers}, MaxPieceLength: 1 << 18},
		"low maximum": {TorrentCreationParams: qbt.TorrentCreationParams{Trackers: trackers[:1]}, MaxPieceLength: 1 << 14, NoDate: true,
			NoCreator: true, Entropy: true},
		"include": {TorrentCreationParams: qbt.TorrentCreationParams{Trackers: trackers}, IncludePatterns: []string{"*.nfo"}},
		"exclude": {TorrentCreationParams: qbt.TorrentCreationParams{Trackers: trackers}, ExcludePatterns: []string{"extras", "*.srt"}, Name: "Other name"},
		"empty":   {TorrentCreationParams: qbt.TorrentCreationParams{Trackers: trackers}, IncludePatterns: []string{"*.txt"}},
		"limited": {TorrentCreationParams: qbt.TorrentCreationParams{Trackers: trackers[1:2]}},
		"folder":  {},
	}
	type outcome struct {
		plans []creatorPlan
		err   bool
	}
	plan := func(t *testing.T, p CreatorParams) outcome {
		t.Helper()
		require.NoError(t, p.checkTargets())
		plans, err := creatorPlans(t.Context(), p, map[uint]metainfo.Info{22: {}})
		return outcome{plans, err != nil}
	}
	for _, size := range []int64{1 << 20, 3 << 30, 300 << 30} {
		source := creatorSource(t, size)
		for name, p := range params {
			p.SourcePath = source
			t.Run(fmt.Sprintf("%s %d MiB", name, size>>20), func(t *testing.T) {
				got := plan(t, p)
				breakTempDir(t)
				require.Equal(t, plan(t, p), got)
			})
		}
	}
}

func TestCreatorPlansPreferNearestReusableSharedLength(t *testing.T) {
	source := filepath.Join(t.TempDir(), "feature.mkv")
	require.NoError(t, os.WriteFile(source, make([]byte, 1<<20), 0o600))
	p := CreatorParams{
		SourcePath: source, Source: "SAME",
		Trackers: []string{"https://one.example.invalid/announce", "https://two.example.invalid/announce"},
	}
	plans, err := creatorPlans(t.Context(), p, map[uint]metainfo.Info{15: {}, 21: {}})
	require.NoError(t, err)
	require.Len(t, plans, 1)
	require.Equal(t, uint(15), *plans[0].options.PieceLengthExp)
}

func TestCreatorStandInMatchesEveryTorrentSize(t *testing.T) {
	opts := mkbrr.CreateOptions{Path: creatorSource(t, 1), IncludePatterns: []string{"*.nfo"}, NoDate: true, NoCreator: true}
	for length := range 120 {
		opts.Comment = strings.Repeat("c", length)
		source, err := mkbrr.PlanCreate(opts)
		require.NoError(t, err)
		standIn, err := creatorStandIn(source, false)
		require.NoError(t, err, length)
		require.NoError(t, os.Remove(standIn.Path))
	}
}

func TestCreatorProgressCountsNewHashesOnly(t *testing.T) {
	const existing = 128 << 20
	source := filepath.Join(t.TempDir(), "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("feature"), 0o600))

	db := testdb.NewMigratedSQLite(t, "creator-progress")
	store, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	local, startSeeding := false, false
	instance, err := store.Create(t.Context(), "selected", "http://127.0.0.1:1", "user", "pass", nil, nil, false, &local)
	require.NoError(t, err)
	pool, err := NewClientPool(store, models.NewInstanceErrorStore(db), 0)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	sm := NewSyncManager(pool, nil)
	_, _, warning, err := sm.createLocalTorrent(t.Context(), &localCreation{instanceID: instance.ID, params: CreatorParams{
		TorrentCreationParams: qbt.TorrentCreationParams{
			SourcePath: source, TorrentFilePath: source + ".torrent", PieceSize: existing, StartSeeding: &startSeeding,
		},
	}})
	require.NoError(t, err)
	require.Empty(t, warning)

	for name, tc := range map[string]struct {
		trackers []string
		force    bool
		reused   []bool
		progress float64
	}{
		"no tracker":      {reused: []bool{true}},
		"forced":          {force: true, reused: []bool{false}, progress: 99},
		"new, then reuse": {trackers: []string{"https://hdbits.org", "https://tracker.example.invalid/announce"}, reused: []bool{false, true}, progress: 99},
	} {
		t.Run(name, func(t *testing.T) {
			job := &localCreation{instanceID: instance.ID, params: CreatorParams{
				TorrentCreationParams: qbt.TorrentCreationParams{SourcePath: source, StartSeeding: &startSeeding, Trackers: tc.trackers},
				TrackerMode:           "individual", ForceNewHash: tc.force,
			}}
			artifacts, _, _, err := sm.createLocalTorrent(t.Context(), job)
			require.NoError(t, err)
			require.Len(t, artifacts, len(tc.reused))
			for i, reused := range tc.reused {
				require.Equal(t, reused, artifacts[i].Reused)
				require.Equal(t, reused, artifacts[i].PieceSize == existing)
			}
			require.InDelta(t, tc.progress, job.status.Progress, 0)
		})
	}
}
