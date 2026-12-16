// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	mkbrr "github.com/autobrr/mkbrr/torrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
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

func TestCreatorMetainfoWebSeeds(t *testing.T) {
	info := metainfo.Info{
		Name: "feature.mkv", PieceLength: 16 << 10, Length: 1,
		Pieces: make([]byte, metainfo.HashSize), Private: new(false),
	}
	wantInfo, err := bencode.Marshal(&info)
	require.NoError(t, err)
	for name, seeds := range map[string][]string{
		"empty":     {},
		"populated": {"https://cdn.example.invalid/feature.mkv", "https://mirror.example.invalid/feature.mkv"},
	} {
		t.Run(name, func(t *testing.T) {
			opts := mkbrr.CreateOptions{Name: info.Name, WebSeeds: seeds, NoDate: true, NoCreator: true}
			base, err := creatorMetainfo(info, opts)
			require.NoError(t, err)
			data, _, err := encodeCreatorVariant(base, opts, 0, creatorArtifactBudget, creatorArtifactBudget)
			require.NoError(t, err)

			var wire map[string]bencode.Bytes
			require.NoError(t, bencode.Unmarshal(data, &wire))
			require.Equal(t, bencode.Bytes(wantInfo), wire["info"])
			if len(seeds) == 0 {
				require.NotContains(t, wire, "url-list")
				return
			}
			wantSeeds, err := bencode.Marshal(seeds)
			require.NoError(t, err)
			require.Equal(t, bencode.Bytes(wantSeeds), wire["url-list"])
		})
	}
}

func TestCreatorHashesSelectedSymlinkContent(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "creator-symlink")
	store, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	instance, err := store.Create(t.Context(), "selected", "http://127.0.0.1:1", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	pool, err := NewClientPool(store, models.NewInstanceErrorStore(db), 0)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	sm := NewSyncManager(pool, nil)

	for _, tc := range []struct {
		name, target string
		directory    bool
		ambiguous    bool
	}{
		{"single direct", "../target/feature.mkv", false, false},
		{"nested direct", "../target/feature.mkv", true, false},
		{"single ambiguous", "../alias/../feature.mkv", false, true},
		{"nested ambiguous", "../alias/../feature.mkv", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			folder := filepath.Join(dir, "source")
			deep := filepath.Join(dir, "target", "deep")
			require.NoError(t, os.Mkdir(folder, 0o700))
			require.NoError(t, os.MkdirAll(deep, 0o700))
			require.NoError(t, os.WriteFile(filepath.Join(filepath.Dir(deep), "feature.mkv"), []byte("selected"), 0o600))
			require.NoError(t, os.WriteFile(filepath.Join(dir, "feature.mkv"), []byte("different"), 0o600))
			testutil.SymlinkOrSkip(t, deep, filepath.Join(dir, "alias"))
			link := filepath.Join(folder, "selected.mkv")
			testutil.SymlinkOrSkip(t, filepath.FromSlash(tc.target), link)
			data, err := os.ReadFile(link)
			require.NoError(t, err)
			if tc.ambiguous && string(data) == "different" {
				t.Skip("filesystem resolves this link to the same file as lexical cleaning")
			}
			require.Equal(t, "selected", string(data))
			source := link
			if tc.directory {
				source = folder
			}
			output := filepath.Join(dir, "result.torrent")
			artifacts, files, _, err := sm.createLocalTorrent(t.Context(), &localCreation{instanceID: instance.ID, params: CreatorParams{
				ForceNewHash: true,
				TorrentCreationParams: qbt.TorrentCreationParams{
					SourcePath: source, TorrentFilePath: output, StartSeeding: new(false),
				},
			}})
			if tc.ambiguous {
				require.ErrorContains(t, err, "resolves to a different file")
				require.Empty(t, artifacts)
				require.NoFileExists(t, output)
				return
			}
			require.NoError(t, err)
			require.Len(t, files, 1)
			mi, err := metainfo.Load(bytes.NewReader(files[0]))
			require.NoError(t, err)
			info, err := mi.UnmarshalInfo()
			require.NoError(t, err)
			require.Equal(t, metainfo.HashBytes(data).Bytes(), info.Pieces)
			require.Equal(t, filepath.Base(source), info.Name)
			if tc.directory {
				require.Len(t, info.Files, 1)
				require.Equal(t, []string{"selected.mkv"}, info.Files[0].Path)
			}
		})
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

func TestCreatorArtifactCapacity(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("feature"), 0o600))
	oversized := filepath.Join(creatorSource(t, 300<<30), "video.mkv")
	firstClient, secondClient := qbtstub.New(t, dir), qbtstub.New(t, dir)
	db := testdb.NewMigratedSQLite(t, "creator-artifact-capacity")
	store, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	first, err := store.Create(t.Context(), "first", firstClient.URL, "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	second, err := store.Create(t.Context(), "second", secondClient.URL, "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	pool, err := NewClientPool(store, models.NewInstanceErrorStore(db), 0)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	sm := NewSyncManager(nil, nil)
	sm.clientPool = pool
	pool.SetSyncManager(sm)
	c := &sm.torrentCreator
	c.ready = make(chan struct{})
	waitForIdle := func(ctx context.Context) {
		t.Helper()
		select {
		case c.ready <- struct{}{}:
		case <-ctx.Done():
			t.Fatal("creator did not finish the queued jobs")
		}
	}
	create := func(instanceID int, p CreatorParams) CreatorTask {
		t.Helper()
		res, err := sm.CreateTorrent(t.Context(), instanceID, p, true, nil)
		require.NoError(t, err)
		ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
		defer func() {
			cancel()
			c.worker.Wait()
		}()
		c.worker.Go(func() { sm.runCreations(ctx) })
		waitForIdle(ctx)
		tasks, err := sm.GetTorrentCreationStatus(t.Context(), instanceID, res.TaskID, "mkbrr", true)
		require.NoError(t, err)
		return tasks[0]
	}
	download := func(instanceID int, task CreatorTask, index int) []byte {
		t.Helper()
		data, err := sm.GetTorrentCreationFile(t.Context(), instanceID, task.TaskID, index, true)
		require.NoError(t, err)
		return data
	}
	params := CreatorParams{
		SourcePath: source, PieceSize: 32 << 10, StartSeeding: new(false),
		Trackers:   []string{"https://one.example.invalid/announce", "https://two.example.invalid/announce"},
		SourceHost: "qui", ForceNewHash: true, TrackerMode: "individual", NoDate: true, NoCreator: true,
	}
	kept := create(first.ID, params)
	require.Equal(t, qbt.TorrentCreationStatusFinished, kept.Status, kept.ErrorMessage)
	firstBytes := bytes.Clone(download(first.ID, kept, 0))
	secondBytes := bytes.Clone(download(first.ID, kept, 1))
	c.artifactBytes += creatorArtifactBudget - (2*len(firstBytes) + len(secondBytes))
	withSideEffects := params
	withSideEffects.StartSeeding = new(true)
	withSideEffects.TorrentFilePath = filepath.Join(dir, "result.torrent")
	failed := create(second.ID, withSideEffects)
	require.Equal(t, qbt.TorrentCreationStatusFailed, failed.Status)
	require.Equal(t, "artifactStorageFull", failed.ErrorCode)
	require.Empty(t, failed.Artifacts)
	require.NoFileExists(t, filepath.Join(dir, "result-1.torrent"))
	require.NoFileExists(t, filepath.Join(dir, "result-2.torrent"))
	require.Empty(t, secondClient.LastParams("torrents/add"))
	require.Equal(t, firstBytes, download(first.ID, kept, 0))
	require.Equal(t, secondBytes, download(first.ID, kept, 1))

	tooLarge := withSideEffects
	tooLarge.SourcePath = oversized
	require.Equal(t, "artifactTaskTooLarge", create(second.ID, tooLarge).ErrorCode)

	singleParams := params
	singleParams.Trackers = params.Trackers[:1]
	single := create(second.ID, singleParams)
	require.Equal(t, firstBytes, download(second.ID, single, 0))
	require.NoError(t, sm.DeleteTorrentCreationTask(t.Context(), first.ID, kept.TaskID, true))
	_, err = sm.GetTorrentCreationFile(t.Context(), first.ID, kept.TaskID, 0, true)
	require.ErrorIs(t, err, qbt.ErrTorrentCreationTaskNotFound)
	completed := create(second.ID, withSideEffects)
	require.Equal(t, qbt.TorrentCreationStatusFinished, completed.Status, completed.ErrorMessage)
	require.Equal(t, firstBytes, download(second.ID, completed, 0))
	require.Equal(t, secondBytes, download(second.ID, completed, 1))
	require.FileExists(t, filepath.Join(dir, "result-1.torrent"))
	require.FileExists(t, filepath.Join(dir, "result-2.torrent"))
	require.NotEmpty(t, secondClient.LastParams("torrents/add"))

	require.NoError(t, sm.DeleteTorrentCreationTask(t.Context(), second.ID, completed.TaskID, true))
	kept = create(first.ID, singleParams)
	require.Equal(t, firstBytes, download(first.ID, kept, 0))
	started, release := make(chan struct{}), make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	gate := sync.OnceFunc(func() {
		close(started)
		<-release
	})
	firstClient.SetOnAdd(func(string) { gate() })
	running := singleParams
	running.StartSeeding = new(true)
	active, err := sm.CreateTorrent(t.Context(), first.ID, running, true, nil)
	require.NoError(t, err)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer func() {
		unblock()
		cancel()
		c.worker.Wait()
	}()
	c.worker.Go(func() { sm.runCreations(ctx) })
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal("creator did not reach publication")
	}
	queued, err := sm.CreateTorrent(t.Context(), first.ID, singleParams, true, nil)
	require.NoError(t, err)

	require.NoError(t, pool.DeleteInstance(t.Context(), first.ID))
	_, err = store.Get(t.Context(), first.ID)
	require.ErrorIs(t, err, models.ErrInstanceNotFound)
	c.mu.Lock()
	_, keptPresent := c.jobs[kept.TaskID]
	_, activePresent := c.jobs[active.TaskID]
	_, queuedPresent := c.jobs[queued.TaskID]
	pending := len(c.pending)
	c.mu.Unlock()
	require.False(t, keptPresent, "completed task survived instance deletion")
	require.False(t, activePresent, "running task survived instance deletion")
	require.False(t, queuedPresent, "queued task survived instance deletion")
	require.Zero(t, pending)

	next, err := sm.CreateTorrent(t.Context(), second.ID, params, true, nil)
	require.NoError(t, err)
	unblock()
	waitForIdle(ctx)
	tasks, err := sm.GetTorrentCreationStatus(t.Context(), second.ID, next.TaskID, "mkbrr", true)
	require.NoError(t, err)
	require.Equal(t, qbt.TorrentCreationStatusFinished, tasks[0].Status, tasks[0].ErrorMessage)
	require.Equal(t, firstBytes, download(second.ID, tasks[0], 0))
	require.Equal(t, secondBytes, download(second.ID, tasks[0], 1))
	require.Equal(t, firstBytes, download(second.ID, single, 0))
}
