// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
)

type countingSync struct {
	serviceSync
	mu    sync.Mutex
	calls []string
}

func (c *countingSync) GetTorrentFilesBatch(ctx context.Context, instanceID int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	c.mu.Lock()
	for _, h := range hashes {
		c.calls = append(c.calls, fmt.Sprintf("%d:%s", instanceID, h))
	}
	c.mu.Unlock()
	return c.serviceSync.GetTorrentFilesBatch(ctx, instanceID, hashes, read)
}

func (c *countingSync) take() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	calls := c.calls
	c.calls = nil
	return calls
}

func sessionFixtures(t *testing.T, offline bool) (*Service, *countingSync, []string) {
	t.Helper()
	root := t.TempDir()
	dir := func(parts ...string) string { return filepath.Join(append([]string{root}, parts...)...) }
	write := func(path string, size int) {
		require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o755))
		require.NoError(t, os.WriteFile(path, make([]byte, size), 0o600))
	}

	var lib []crossMatchFixture
	add := func(instanceID int, hash, name, savePath, contentPath string, files qbt.TorrentFiles, size int64) {
		f := crossMatchTorrent(instanceID, hash, name, savePath, contentPath, files)
		f.view.Size = size
		if size == 0 {
			f.view.Size = sourceFilesTotalSize(files)
		}
		lib = append(lib, f)
	}

	const pack = "Coral.Reef.S01.1080p.WEB.h264-GRP"
	packDir := dir("tv", pack)
	write(filepath.Join(packDir, "e1.mkv"), 100)
	write(filepath.Join(packDir, "e2.mkv"), 101)
	write(filepath.Join(packDir, "extra.nfo"), 5)
	add(1, "aa01", pack, dir("tv"), packDir, qbt.TorrentFiles{{Name: pack + "/e1.mkv", Size: 100}, {Name: pack + "/e2.mkv", Size: 101}}, 0)
	add(1, "aa02", "Coral.Reef.S01E01.1080p.WEB.h264-OTHER", packDir, packDir, qbt.TorrentFiles{{Name: "e1.mkv", Size: 100}, {Name: "extra.nfo", Size: 5}}, 0)
	add(1, "aa03", "Quiet.Notes.2020.1080p.BluRay.x264-NFO", packDir, filepath.Join(packDir, "extra.nfo"), qbt.TorrentFiles{{Name: "extra.nfo", Size: 5}}, 0)

	flat := dir("flat")
	add(1, "bb01", "Night.Ferry.2019.1080p.BluRay.x264-GRP", flat, flat, qbt.TorrentFiles{{Name: "ferry.mkv", Size: 15}, {Name: "ferry.nfo", Size: 2}}, 0)
	add(1, "bb02", "Silent.Shore.2021.1080p.BluRay.x264-GRP", flat, flat, qbt.TorrentFiles{{Name: "shore.mkv", Size: 25}, {Name: "shore.nfo", Size: 3}}, 0)

	const movie = "Lantern.Bay.2023.1080p.BluRay.x264-GRP"
	add(1, "cc00", movie, dir("x"), dir("x", movie+".mkv"), nil, 1000)
	add(1, "cc01", movie, dir("p1"), dir("p1", movie+".mkv"), qbt.TorrentFiles{{Name: movie + ".mkv", Size: 1000}}, 0)
	add(1, "cc02", movie, dir("p2"), dir("p2", movie+".mkv"), qbt.TorrentFiles{{Name: movie + ".mkv", Size: 1000}}, 0)

	const ep = "Amber.Field.S02E03.1080p.WEB.h264-GRP"
	add(1, "dd00", ep, dir("dx"), dir("dx", ep+".mkv"), nil, 700)
	add(1, "dd01", "Amber Field S02E03 1080p WEB h264-GRP", dir("dr"), dir("dr", ep+".mkv"), qbt.TorrentFiles{{Name: ep + ".mkv", Size: 700}}, 0)

	const probePack, probeEp = "Glass.Hill.S03.1080p.WEB.h264-GRP", "Glass.Hill.S03E01.1080p.WEB.h264-GRP"
	add(1, "ee00", probeEp, dir("ex"), dir("ex", probeEp+".mkv"), nil, 900)
	add(1, "ee01", probePack, dir("ep"), dir("ep", probePack), qbt.TorrentFiles{{Name: probePack + "/" + probeEp + ".mkv", Size: 900}}, 0)

	const grouped = "Glass.Hill.2020.1080p.BluRay.x264-GRP"
	add(1, "hh00", grouped, dir("hx"), dir("hx", "g.mkv"), nil, 1234)
	add(1, "hh01", "Glass.Hill.2020.1080p.BluRay.x264", dir("h1"), dir("h1", "g.mkv"), qbt.TorrentFiles{{Name: "g.mkv", Size: 1234}}, 0)
	add(1, "hh02", "Glass Hill 2020 1080p BluRay x264", dir("h2"), dir("h2", "g.mkv"), qbt.TorrentFiles{{Name: "g.mkv", Size: 1234}}, 0)

	const shared = "Still.Harbor.2022.1080p.BluRay.x264-GRP"
	write(dir("shared", shared+".mkv"), 40)
	sharedFiles := qbt.TorrentFiles{{Name: shared + ".mkv", Size: 40}}
	add(1, "ff01", shared, dir("shared"), dir("shared", shared+".mkv"), sharedFiles, 0)
	add(2, "ff02", shared, dir("shared"), dir("shared", shared+".mkv"), sharedFiles, 0)
	add(1, "gg01", "Lone.Pier.2024.1080p.BluRay.x264-GRP", dir("lone"), dir("lone", "pier.mkv"), qbt.TorrentFiles{{Name: "pier.mkv", Size: 77}}, 0)

	sm := deleteMatchLibrary(lib...)
	for _, f := range lib {
		if f.files == nil {
			delete(sm.files, f.view.Hash)
		}
	}
	instances := []*models.Instance{
		{ID: 1, Name: "home", IsActive: true, HasLocalFilesystemAccess: true},
		{ID: 2, Name: "second", IsActive: true, HasLocalFilesystemAccess: true},
	}
	if offline {
		instances = append(instances, &models.Instance{ID: 3, Name: "third", IsActive: true, HasLocalFilesystemAccess: true})
	}
	counter := &countingSync{serviceSync: &failingPeerSyncManager{tierSyncManager: sm, failInstanceID: 3}}
	svc := testService(t, localMatchParts(counter, instances...))

	var hashes []string
	for _, f := range lib {
		if f.view.InstanceID == 1 {
			hashes = append(hashes, f.view.Hash)
		}
	}
	return svc, counter, hashes
}

var sessionNeeds = CrossMatchNeeds{SameExists: true, SameSeeding: true, SameTags: true, SameContent: true, OtherExists: true, OtherSeeding: true}

func componentOf(links map[string][]string, hash string) []string {
	undirected := make(map[string]map[string]struct{})
	for a, next := range links {
		for _, b := range next {
			for _, p := range [2][2]string{{a, b}, {b, a}} {
				if undirected[p[0]] == nil {
					undirected[p[0]] = make(map[string]struct{})
				}
				undirected[p[0]][p[1]] = struct{}{}
			}
		}
	}
	seen := map[string]struct{}{hash: {}}
	queue := []string{hash}
	for len(queue) > 0 {
		h := queue[0]
		queue = queue[1:]
		for n := range undirected[h] {
			if _, ok := seen[n]; !ok {
				seen[n] = struct{}{}
				queue = append(queue, n)
			}
		}
	}
	return slices.Sorted(maps.Keys(seen))
}

func setHas(m map[string]struct{}, h string) bool { _, ok := m[h]; return ok }

func openTestSession(t *testing.T, svc *Service) CrossMatchSession {
	t.Helper()
	sess, err := svc.OpenCrossMatchSession(t.Context(), 1, sessionNeeds)
	require.NoError(t, err)
	return sess
}

func TestCrossMatchSession_ScopedAskEqualsWholeLibrary(t *testing.T) {
	t.Parallel()

	chain := []string{"aa01", "aa02", "aa03"}
	unread := []string{"cc00", "cc01", "cc02"}
	release := []string{"dd00", "dd01"}
	oneWay := []string{"hh00", "hh01", "hh02"}
	want := map[string][]string{
		"aa01": chain, "aa02": chain, "aa03": chain,
		"bb01": {"bb01"}, "bb02": {"bb02"},
		"cc00": unread, "cc01": unread, "cc02": unread,
		"dd00": release, "dd01": release,
		"ee00": {"ee00"}, "ee01": {"ee01"},
		"ff01": {"ff01"}, "gg01": {"gg01"},
		"hh00": oneWay, "hh01": oneWay, "hh02": oneWay,
	}

	for _, offline := range []bool{false, true} {
		t.Run(map[bool]string{false: "second instance online", true: "offline third instance"}[offline], func(t *testing.T) {
			t.Parallel()
			svc, _, library := sessionFixtures(t, offline)
			ctx := t.Context()

			whole := openTestSession(t, svc).Resolve(ctx, ResolveRequest{All: true, Groups: true, OtherShared: true})
			for _, h := range library {
				require.Equal(t, want[h], componentOf(whole.SameInstanceContentByHash, h), "whole-library group of %s", h)
			}
			require.Equal(t, map[string]struct{}{"ff01": {}}, whole.OtherInstanceShared)
			if offline {
				require.Equal(t, []string{"third"}, whole.OfflineLocalInstances)
				require.Len(t, whole.OtherInstanceSharedUnknown, len(library))
			} else {
				require.Empty(t, whole.OtherInstanceSharedUnknown)
			}

			for _, ask := range [][]string{
				{"aa03"}, {"bb01"}, {"cc00"}, {"cc01"}, {"dd00"}, {"dd01"}, {"ee00"}, {"ee01"},
				{"ff01"}, {"gg01"}, {"hh00"}, {"hh01"}, {"hh02"},
				{"aa01", "aa02"},
				{"aa01", "cc01"},
			} {
				scoped := openTestSession(t, svc).Resolve(ctx, ResolveRequest{Hashes: ask, Groups: true, OtherShared: true})
				facts := openTestSession(t, svc).Resolve(ctx, ResolveRequest{Hashes: ask})
				for _, h := range ask {
					require.Equal(t, want[h], componentOf(scoped.SameInstanceContentByHash, h), "scoped group of %s", h)
					compareFacts(t, "no groups", h, facts, whole)
					for _, member := range want[h] {
						compareFacts(t, "groups", member, scoped, whole)
					}
				}
				require.Equal(t, whole.OtherInstanceShared, scoped.OtherInstanceShared, "the library-wide shared check")
				require.Equal(t, whole.OtherInstanceSharedUnknown, scoped.OtherInstanceSharedUnknown)
				require.Equal(t, whole.OfflineLocalInstances, scoped.OfflineLocalInstances)
			}
		})
	}
}

func compareFacts(t *testing.T, mode, h string, scoped, full *CrossMatchResult) {
	t.Helper()
	for name, pair := range map[string][2]map[string]struct{}{
		"SameExists":   {scoped.SameInstanceExists, full.SameInstanceExists},
		"SameSeeding":  {scoped.SameInstanceSeeding, full.SameInstanceSeeding},
		"SameUnknown":  {scoped.SameInstanceUnknown, full.SameInstanceUnknown},
		"OtherExists":  {scoped.OtherInstanceExists, full.OtherInstanceExists},
		"OtherSeeding": {scoped.OtherInstanceSeeding, full.OtherInstanceSeeding},
		"OtherUnknown": {scoped.OtherInstanceUnknown, full.OtherInstanceUnknown},
	} {
		require.Equal(t, setHas(pair[1], h), setHas(pair[0], h), "(%s) %s %s", mode, h, name)
	}
	require.Equal(t, full.SameInstanceTagsByHash[h], scoped.SameInstanceTagsByHash[h], h)
}

func TestCrossMatchSession_ReadsOnlyTheClosure(t *testing.T) {
	t.Parallel()
	svc, counter, _ := sessionFixtures(t, false)
	ctx := t.Context()

	sess := openTestSession(t, svc)
	require.Empty(t, counter.take(), "open reads no file list")

	sess.Resolve(ctx, ResolveRequest{Groups: true})
	require.Empty(t, counter.take(), "an empty request reads nothing")

	sess.Resolve(ctx, ResolveRequest{Hashes: []string{"gg01"}, Groups: true})
	require.Empty(t, counter.take(), "a torrent with no pick and no path group needs no list")

	result := sess.Resolve(ctx, ResolveRequest{Hashes: []string{"aa03"}, Groups: true})
	require.ElementsMatch(t, []string{"1:aa01", "1:aa02", "1:aa03"}, counter.take(), "the chain reads only its path group")
	require.ElementsMatch(t, []string{"aa01", "aa02", "aa03"}, slices.Collect(maps.Keys(result.MemberFiles)))

	sess.Resolve(ctx, ResolveRequest{Hashes: []string{"hh01"}, Groups: true})
	require.ElementsMatch(t, []string{"1:hh00", "1:hh01", "1:hh02", "1:hh00"}, counter.take(), "the one-way link reads the torrents that pick X")

	sess.Resolve(ctx, ResolveRequest{Hashes: []string{"aa03", "hh01"}, Groups: true})
	require.Empty(t, counter.take(), "a second ask reads from the memo")

	sess.Resolve(ctx, ResolveRequest{Hashes: []string{"ff01"}, OtherShared: true})
	require.ElementsMatch(t, []string{"1:ff01", "2:ff02"}, counter.take(), "the shared check reads the trusted candidates")
	sess.Resolve(ctx, ResolveRequest{OtherShared: true})
	require.Empty(t, counter.take(), "the shared check runs once")

	openTestSession(t, svc).Resolve(ctx, ResolveRequest{All: true, Groups: true})
	require.ElementsMatch(t, []string{
		"1:aa01", "1:aa02", "1:aa03", "1:bb01", "1:bb02", "1:cc00", "1:cc00", "1:cc01", "1:cc02",
		"1:dd00", "1:dd00", "1:dd01", "1:ff01", "1:hh00", "1:hh00", "1:hh01", "1:hh02", "2:ff02",
	}, counter.take(), "a whole-library ask reads the lists of every group and pick")

	reads := svc.readLocalTorrents(ctx, 1, viewTorrents(must(svc.syncManager.GetCachedInstanceTorrents(ctx, 1))))
	require.Empty(t, reads)
	require.Empty(t, counter.take())
}

func TestCrossMatchSession_FactAskReadsNoClosure(t *testing.T) {
	t.Parallel()
	svc, counter, _ := sessionFixtures(t, false)
	for hash, want := range map[string][]string{
		"gg01": nil,
		"bb01": {"1:bb01", "1:bb02"},
		"aa03": {"1:aa01", "1:aa02", "1:aa03"},
		"cc01": {"1:cc00", "1:cc01", "1:cc02", "1:cc00"},
		"ff01": {"1:ff01", "2:ff02"},
		"hh00": nil,
	} {
		sess := openTestSession(t, svc)
		sess.Resolve(t.Context(), ResolveRequest{Hashes: []string{hash}})
		require.ElementsMatch(t, want, counter.take(), hash)
	}
}

func TestCrossMatchSession_LocalReadsFillTheLibrary(t *testing.T) {
	t.Parallel()
	sm := deleteMatchLibrary(
		crossMatchTorrent(1, "aaaa", "Lone.Pier.2024.1080p.BluRay.x264-GRP", "/d/a", "/d/a/a.mkv", qbt.TorrentFiles{{Name: "a.mkv", Size: 1}}),
		crossMatchTorrent(1, "bbbb", "Season 1", "/d/b", "/d/b/Season 1", qbt.TorrentFiles{{Name: "Season 1/Show.S01E01.mkv", Size: 2}}),
		crossMatchTorrent(1, "cccc", "Season 2", "/d/c", "/d/c/Season 2", qbt.TorrentFiles{{Name: "Season 2/Show.S02E01.mkv", Size: 3}}),
	)
	counter := &countingSync{serviceSync: sm}
	parts := localMatchParts(counter)
	parts.Settings = fixedSettings{settings: &models.CrossSeedAutomationSettings{}}
	svc := testService(t, parts)
	require.True(t, nameNeedsFiles(svc.matcher().readName("Season 1").release))

	sess := openTestSession(t, svc)
	require.Empty(t, counter.take())
	sess.Resolve(t.Context(), ResolveRequest{Hashes: []string{"aaaa"}, Groups: true})
	require.ElementsMatch(t, []string{"1:bbbb", "1:cccc"}, counter.take())
}

func TestCrossMatchSession_InstanceListFailureIsUnknown(t *testing.T) {
	t.Parallel()
	svc, _, library := sessionFixtures(t, false)
	svc.instanceStore.(*orderedInstanceStore).listErr = errors.New("instance list unavailable")

	result := openTestSession(t, svc).Resolve(t.Context(), ResolveRequest{Hashes: []string{"aa01"}, Groups: true, OtherShared: true})
	require.Equal(t, []string{"aa01", "aa02", "aa03"}, componentOf(result.SameInstanceContentByHash, "aa01"), "the groups stay")
	require.Len(t, result.SameInstanceUnknown, len(library))
	require.Len(t, result.OtherInstanceUnknown, len(library))
	require.Len(t, result.OtherInstanceSharedUnknown, len(library))
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func TestCrossMatchSession_OtherInstanceBeforeLocalPaths(t *testing.T) {
	t.Parallel()
	name := "Harbor.Stones.2024.1080p.WEB.h264-GRP"
	files := qbt.TorrentFiles{{Name: "Film.mkv", Size: 100}, {Name: "notes.NFO", Size: 1}}
	svc := tierService(t, deleteMatchLibrary(
		withTotalSize(crossMatchTorrent(1, cgA, name, "/data", "/data/Film.mkv", files)),
		withTotalSize(crossMatchTorrent(2, cgB, name, "/elsewhere", "/elsewhere/Film.mkv", files)),
	))
	session, err := svc.OpenCrossMatchSession(t.Context(), 1, CrossMatchNeeds{OtherExists: true})
	require.NoError(t, err)
	result := session.Resolve(t.Context(), ResolveRequest{All: true})
	require.Contains(t, result.OtherInstanceExists, cgA)
	batch := session.(*crossMatchSession).files
	for _, data := range batch.byKey {
		require.Empty(t, data.data.paths)
	}
	data, ok := batch.get(t.Context(), 1, cgA, "/data")
	require.True(t, ok)
	require.Equal(t, map[string]struct{}{"/data/film.mkv": {}}, data.data.paths)
	require.Equal(t, []int64{100}, data.data.sizes)
}

func TestCrossMatchSession_HardlinkUsesOnlyBatchFiles(t *testing.T) {
	t.Parallel()
	source, candidate := writeHardlinkFixture(t, cmEpisodeFile, true)
	sm := deleteMatchLibrary(
		withTotalSize(crossMatchTorrent(1, cgA, cmEpisode, source, filepath.Join(source, cmEpisodeFile), cmFile(cmEpisodeFile, 4))),
		withTotalSize(crossMatchTorrent(2, cgB, cmEpisode, candidate, candidate, qbt.TorrentFiles{{Name: cmEpisodeFile, Size: 4}, {Name: "Menu.m2ts", Size: 9}})),
	)
	counter := &countingSync{serviceSync: sm}
	svc := testService(t, localMatchParts(counter,
		&models.Instance{ID: 1, IsActive: true, HasLocalFilesystemAccess: true},
		&models.Instance{ID: 2, IsActive: true, HasLocalFilesystemAccess: true},
	))
	result := svc.BuildCrossMatchSets(t.Context(), 1, CrossMatchNeeds{OtherExists: true})
	require.Contains(t, result.OtherInstanceExists, cgA)
	require.ElementsMatch(t, []string{"1:" + cgA, "2:" + cgB}, counter.take())
	for id, hash := range map[int]string{1: cgA, 2: cgB} {
		_, cached := svc.torrentFilesCache.Get(cacheKeyForTorrentFiles(id, hash))
		require.False(t, cached)
	}
}
