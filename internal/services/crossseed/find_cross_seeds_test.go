// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil"
)

func newSecondMountFixture(t *testing.T, root string) (dataDir, linkDir, mountDir string) {
	t.Helper()
	const dataName, mountName = "data", "mount"
	dataDir, linkDir, mountDir = filepath.Join(root, dataName), filepath.Join(root, "links"), filepath.Join(root, mountName)
	for _, dir := range []string{dataDir, linkDir} {
		require.NoError(t, os.Mkdir(dir, 0o755))
	}
	err := os.Symlink(dataDir, mountDir)
	if testutil.IsWindowsSymlinkPrivilegeError(err) {
		cmd := exec.CommandContext(t.Context(), "cmd.exe", "/d", "/c", "mklink", "/j", mountName, dataName)
		cmd.Dir = root
		out, err := cmd.CombinedOutput()
		require.NoError(t, err, "%s", out)
		t.Cleanup(func() { require.NoError(t, os.Remove(mountDir)) })
	} else {
		require.NoError(t, err)
	}
	return dataDir, linkDir, mountDir
}

func crossSeedsService(tb testing.TB, torrents ...crossMatchFixture) (*Service, *tierSyncManager) {
	svc, sm := deleteMatchService(tb, torrents...)
	svc.instanceStore = newOrderedInstanceStore(
		&models.Instance{ID: 1, Name: "local", IsActive: true, HasLocalFilesystemAccess: true},
		&models.Instance{ID: 2, Name: "second", IsActive: true, HasLocalFilesystemAccess: true},
	)
	svc.backendPool = fsops.NewPool(svc.instanceStore, local.NewBackend())
	return svc, sm
}

func tabTiers(matches []LocalMatch) map[string]string {
	tiers := make(map[string]string, len(matches))
	for _, match := range matches {
		tiers[strconv.Itoa(match.InstanceID)+"/"+match.Hash] = match.MatchType
	}
	return tiers
}

func findCrossSeeds(t *testing.T, svc *Service, hash string) map[string]string {
	t.Helper()
	response, err := svc.FindCrossSeeds(t.Context(), 1, mustParseHash(t, hash))
	require.NoError(t, err)
	return tabTiers(response.Matches)
}

func TestFindCrossSeedsListsCopiesThatKeepTheirFiles(t *testing.T) {
	t.Parallel()

	const name = "Harbor.Watch.S01E01.1080p.WEB.h264-GRP"
	root := t.TempDir()
	dataDir, otherDir := filepath.Join(root, "data"), filepath.Join(root, "other")
	files := qbt.TorrentFiles{{Name: name + ".mkv", Size: 100}}
	source := crossMatchTorrent(1, crossA, name, dataDir, filepath.Join(dataDir, name+".mkv"), files)
	copyElsewhere := crossMatchTorrent(1, crossB, name, otherDir, filepath.Join(otherDir, name+".mkv"), files)
	sameTorrentOnSecond := crossMatchTorrent(2, crossA, name, dataDir, filepath.Join(dataDir, name+".mkv"), files)
	releaseOnSecond := crossMatchTorrent(2, crossC, "Harbor Watch S01E01 1080p WEB h264-GRP", dataDir, filepath.Join(dataDir, name+".mkv"), files)

	svc, _ := crossSeedsService(t, source, copyElsewhere, sameTorrentOnSecond, releaseOnSecond)
	require.Equal(t, map[string]string{
		"1/" + crossB: matchTypeName,
		"2/" + crossA: matchTypeName,
		"2/" + crossC: matchTypeRelease,
	}, findCrossSeeds(t, svc, crossA))

	matches, err := findDeleteMatches(t, svc, crossA)
	require.NoError(t, err)
	require.Empty(t, matches)
}

func TestFindCrossSeedsHoldsTheDeleteCheck(t *testing.T) {
	t.Parallel()

	const (
		pack    = "Harbor.Watch.S01.1080p.WEB.h264-GRP"
		episode = "Harbor.Watch.S01E01.1080p.WEB.h264-GRP"
		movie   = "Quiet.Coast.2020.1080p.BluRay.x264-GRP"
	)
	root := t.TempDir()
	dataDir, linkDir, otherDir := filepath.Join(root, "data"), filepath.Join(root, "links"), filepath.Join(root, "other")
	for _, dir := range []string{filepath.Join(dataDir, pack), linkDir, otherDir} {
		require.NoError(t, os.MkdirAll(dir, 0o755))
	}
	episodeFile := filepath.Join(dataDir, pack, episode+".mkv")
	require.NoError(t, os.WriteFile(episodeFile, []byte("data"), 0o600))
	movieFile := filepath.Join(dataDir, movie+".mkv")
	require.NoError(t, os.WriteFile(movieFile, []byte("movie"), 0o600))
	require.NoError(t, os.Link(movieFile, filepath.Join(linkDir, "Silent Shore 2020 1080p.mkv")))
	require.NoError(t, os.WriteFile(filepath.Join(otherDir, movie+".mkv"), []byte("movie"), 0o600))

	packFiles := qbt.TorrentFiles{{Name: pack + "/" + episode + ".mkv", Size: 4}}
	library := []crossMatchFixture{
		withTotalSize(crossMatchTorrent(1, crossA, pack, dataDir, filepath.Join(dataDir, pack), packFiles)),
		withTotalSize(crossMatchTorrent(1, crossB, "Harbor Watch S01", dataDir, filepath.Join(dataDir, pack), packFiles)),
		withTotalSize(crossMatchTorrent(1, crossC, episode, filepath.Join(dataDir, pack), episodeFile,
			qbt.TorrentFiles{{Name: episode + ".mkv", Size: 4}})),
		withTotalSize(crossMatchTorrent(1, crossD, movie, dataDir, movieFile, qbt.TorrentFiles{{Name: movie + ".mkv", Size: 5}})),
		withTotalSize(crossMatchTorrent(1, crossE, "Silent Shore 2020 1080p", linkDir, filepath.Join(linkDir, "Silent Shore 2020 1080p.mkv"),
			qbt.TorrentFiles{{Name: "Silent Shore 2020 1080p.mkv", Size: 5}})),
		withTotalSize(crossMatchTorrent(1, crossF, movie, otherDir, filepath.Join(otherDir, movie+".mkv"), qbt.TorrentFiles{{Name: movie + ".mkv", Size: 5}})),
		withTotalSize(crossMatchTorrent(2, crossD, movie, dataDir, movieFile, qbt.TorrentFiles{{Name: movie + ".mkv", Size: 5}})),
	}
	svc, _ := crossSeedsService(t, library...)

	var checked int
	for _, torrent := range library {
		if torrent.view.InstanceID != 1 {
			continue
		}
		hash := torrent.view.Hash
		deleted, err := findDeleteMatches(t, svc, hash)
		require.NoError(t, err)
		tab := findCrossSeeds(t, svc, hash)
		for key, tier := range tabTiers(deleted) {
			require.Equal(t, tier, tab[key], "torrent %s, match %s", hash, key)
			checked++
		}
	}
	require.Equal(t, 9, checked)
}

func TestFindCrossSeedsFindsSharedFilesOnOtherInstances(t *testing.T) {
	t.Parallel()

	const (
		movie   = "Quiet.Coast.2020.1080p.BluRay.x264-GRP"
		linked  = "Silent.Shore.2021.1080p.BluRay.x264-GRP"
		pack    = "Harbor.Watch.S01.1080p.WEB.h264-GRP"
		episode = "Harbor.Watch.S01E01.1080p.WEB.h264-GRP"
	)
	dataDir, linkDir, mountDir := newSecondMountFixture(t, t.TempDir())
	require.NoError(t, os.Mkdir(filepath.Join(dataDir, pack), 0o755))
	write := func(name, data string) {
		require.NoError(t, os.WriteFile(filepath.Join(dataDir, name), []byte(data), 0o600))
	}
	write(movie+".mkv", "movie")
	write(linked+".mkv", "linked")
	require.NoError(t, os.Link(filepath.Join(dataDir, linked+".mkv"), filepath.Join(linkDir, linked+".mkv")))
	write(pack+"/"+episode+".mkv", "ep01")
	write(pack+"/Harbor.Watch.S01E02.1080p.WEB.h264-GRP.mkv", "ep002")

	movieFiles := qbt.TorrentFiles{{Name: movie + ".mkv", Size: 5}}
	linkedFiles := qbt.TorrentFiles{{Name: linked + ".mkv", Size: 6}}
	packDir := filepath.Join(dataDir, pack)
	library := []crossMatchFixture{
		crossMatchTorrent(1, crossA, movie, dataDir, filepath.Join(dataDir, movie+".mkv"), movieFiles),
		crossMatchTorrent(1, crossB, linked, dataDir, filepath.Join(dataDir, linked+".mkv"), linkedFiles),
		crossMatchTorrent(1, crossC, pack, dataDir, packDir, qbt.TorrentFiles{
			{Name: pack + "/" + episode + ".mkv", Size: 4},
			{Name: pack + "/Harbor.Watch.S01E02.1080p.WEB.h264-GRP.mkv", Size: 5},
		}),
		crossMatchTorrent(2, crossD, movie, dataDir, filepath.Join(dataDir, movie+".mkv"), movieFiles),
		crossMatchTorrent(2, crossE, movie, mountDir, filepath.Join(mountDir, movie+".mkv"), movieFiles),
		crossMatchTorrent(2, crossF, linked, dataDir, filepath.Join(dataDir, linked+".mkv"), linkedFiles),
		crossMatchTorrent(2, crossG, linked, linkDir, filepath.Join(linkDir, linked+".mkv"), linkedFiles),
		crossMatchTorrent(2, crossH, episode, packDir, filepath.Join(packDir, episode+".mkv"),
			qbt.TorrentFiles{{Name: episode + ".mkv", Size: 4}}),
		crossMatchTorrent(2, crossJ, "qc-home-encode", mountDir, filepath.Join(mountDir, movie+".mkv"), movieFiles),
		crossMatchTorrent(3, crossI, movie, dataDir, filepath.Join(dataDir, movie+".mkv"), movieFiles),
	}
	for i := range library {
		library[i] = withTotalSize(library[i])
	}
	svc, _ := deleteMatchService(t, library...)
	svc.instanceStore = newOrderedInstanceStore(
		&models.Instance{ID: 1, Name: "home", IsActive: true, HasLocalFilesystemAccess: true},
		&models.Instance{ID: 2, Name: "second", IsActive: true, HasLocalFilesystemAccess: true},
		&models.Instance{ID: 3, Name: "box", IsActive: true, SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key",
			SSHHostKeyEncrypted: "enc-hostkey", SSHTier: models.SSHTierExec},
	)
	svc.backendPool = fsops.NewPool(svc.instanceStore, local.NewBackend())

	for hash, want := range map[string]map[string]string{
		crossA: {"2/" + crossD: matchTypeContentPath, "2/" + crossE: matchTypeContentPath, "2/" + crossJ: matchTypeContentPath, "3/" + crossI: matchTypeName},
		crossB: {"2/" + crossF: matchTypeContentPath, "2/" + crossG: matchTypeHardlink},
		crossC: {"2/" + crossH: matchTypeContentPath},
	} {
		response, err := svc.FindCrossSeeds(t.Context(), 1, mustParseHash(t, hash))
		require.NoError(t, err)
		require.Equal(t, want, tabTiers(response.Matches), "torrent %s", hash)
		require.Len(t, response.Matches, len(want), "torrent %s lists a match twice", hash)
	}
}

func TestFindCrossSeedsSkipsSizeOnlyCandidatesWithoutTrustedSource(t *testing.T) {
	t.Parallel()

	files := qbt.TorrentFiles{{Name: "Quiet.Coast.2020.1080p.BluRay.x264-GRP.mkv", Size: 5}}
	svc, sm := deleteMatchService(t,
		withTotalSize(crossMatchTorrent(1, crossA, "Quiet.Coast.2020.1080p.BluRay.x264-GRP", "/data", "/data/Quiet.Coast.2020.1080p.BluRay.x264-GRP.mkv", files)),
		withTotalSize(crossMatchTorrent(2, crossK, "qc-home-encode", "/data", "/data/Quiet.Coast.2020.1080p.BluRay.x264-GRP.mkv", files)),
	)
	sm.failHashes = map[string]bool{crossK: true}
	svc.instanceStore = newOrderedInstanceStore(
		&models.Instance{ID: 1, Name: "remote", IsActive: true},
		&models.Instance{ID: 2, Name: "second", IsActive: true, HasLocalFilesystemAccess: true},
	)

	response, err := svc.FindCrossSeeds(t.Context(), 1, mustParseHash(t, crossA))
	require.NoError(t, err)
	require.Empty(t, response.Matches)
}

func TestBuildCrossMatchSetsFindsSharedFilesOnOtherInstances(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	dataDir, linkDir, mountDir := newSecondMountFixture(t, root)

	var library []crossMatchFixture
	add := func(instanceID int, hash, name, dir string) {
		files := qbt.TorrentFiles{{Name: name + ".mkv", Size: int64(len(name))}}
		library = append(library, withTotalSize(crossMatchTorrent(instanceID, hash, name, dir, filepath.Join(dir, name+".mkv"), files)))
	}
	for _, name := range []string{
		"Quiet.Coast.2020.1080p.BluRay.x264-GRP",
		"Silent.Shore.2021.1080p.BluRay.x264-GRP",
		"Still.Harbor.2022.1080p.BluRay.x264-GRP",
		"Calm.Bay.2023.1080p.BluRay.x264-GRP",
		"Lone.Pier.2024.1080p.BluRay.x264-GRP",
	} {
		require.NoError(t, os.WriteFile(filepath.Join(dataDir, name+".mkv"), []byte(name), 0o600))
	}
	for _, name := range []string{"Still.Harbor.2022.1080p.BluRay.x264-GRP", "Calm.Bay.2023.1080p.BluRay.x264-GRP"} {
		require.NoError(t, os.Link(filepath.Join(dataDir, name+".mkv"), filepath.Join(linkDir, name+".mkv")))
	}
	add(1, crossA, "Quiet.Coast.2020.1080p.BluRay.x264-GRP", dataDir)
	add(1, crossB, "Silent.Shore.2021.1080p.BluRay.x264-GRP", dataDir)
	add(1, crossC, "Still.Harbor.2022.1080p.BluRay.x264-GRP", dataDir)
	add(1, crossD, "Calm.Bay.2023.1080p.BluRay.x264-GRP", dataDir)
	add(1, crossE, "Lone.Pier.2024.1080p.BluRay.x264-GRP", dataDir)
	add(2, crossF, "Quiet.Coast.2020.1080p.BluRay.x264-GRP", dataDir)
	add(2, crossG, "Silent.Shore.2021.1080p.BluRay.x264-GRP", mountDir)
	add(2, crossH, "Still.Harbor.2022.1080p.BluRay.x264-GRP", dataDir)
	add(2, crossI, "Calm.Bay.2023.1080p.BluRay.x264-GRP", linkDir)
	const pack, episode = "Harbor.Watch.S01.1080p.WEB.h264-GRP", "Harbor.Watch.S01E01.1080p.WEB.h264-GRP"
	packDir := filepath.Join(dataDir, pack)
	require.NoError(t, os.MkdirAll(packDir, 0o755))
	for _, name := range []string{episode, "Harbor.Watch.S01E02.1080p.WEB.h264-GRP"} {
		require.NoError(t, os.WriteFile(filepath.Join(packDir, name+".mkv"), []byte(name), 0o600))
	}
	library = append(library, withTotalSize(crossMatchTorrent(1, crossK, pack, dataDir, packDir, qbt.TorrentFiles{
		{Name: pack + "/" + episode + ".mkv", Size: 4},
		{Name: pack + "/Harbor.Watch.S01E02.1080p.WEB.h264-GRP.mkv", Size: 5},
	})))
	add(2, "llll", episode, packDir)
	flatDir := filepath.Join(root, "flat")
	require.NoError(t, os.MkdirAll(flatDir, 0o755))
	for _, name := range []string{"Night.Ferry.mkv", "Night.Ferry.REPACK.mkv", "Night.Ferry.srt"} {
		require.NoError(t, os.WriteFile(filepath.Join(flatDir, name), []byte(name), 0o600))
	}
	library = append(library,
		withTotalSize(crossMatchTorrent(1, "mmmm", "Night.Ferry.2019.1080p.BluRay.x264-GRP", flatDir, flatDir, qbt.TorrentFiles{
			{Name: "Night.Ferry.mkv", Size: 15}, {Name: "Night.Ferry.srt", Size: 15},
		})),
		withTotalSize(crossMatchTorrent(2, "nnnn", "Night.Ferry.2019.REPACK.1080p.BluRay.x264-GRP", flatDir, flatDir, qbt.TorrentFiles{
			{Name: "Night.Ferry.REPACK.mkv", Size: 22}, {Name: "Night.Ferry.srt", Size: 15},
		})),
	)

	needs := CrossMatchNeeds{OtherShared: true}
	shared := map[string]struct{}{crossA: {}, crossB: {}, crossC: {}, crossK: {}, "mmmm": {}}
	for _, tt := range []struct {
		name        string
		third       *models.Instance
		wantUnknown map[string]struct{}
		wantOffline []string
	}{
		{name: "two instances", wantUnknown: map[string]struct{}{}},
		{
			name:        "offline local instance",
			third:       &models.Instance{ID: 3, Name: "third", IsActive: true, HasLocalFilesystemAccess: true},
			wantUnknown: map[string]struct{}{crossA: {}, crossB: {}, crossC: {}, crossD: {}, crossE: {}, crossK: {}, "mmmm": {}},
			wantOffline: []string{"third"},
		},
		{
			name:        "turned-off local instance",
			third:       &models.Instance{ID: 3, Name: "third", HasLocalFilesystemAccess: true},
			wantUnknown: map[string]struct{}{},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			svc, sm := deleteMatchService(t, library...)
			svc.syncManager = &failingPeerSyncManager{tierSyncManager: sm, failInstanceID: 3}
			instances := []*models.Instance{
				{ID: 1, Name: "home", IsActive: true, HasLocalFilesystemAccess: true},
				{ID: 2, Name: "second", IsActive: true, HasLocalFilesystemAccess: true},
			}
			if tt.third != nil {
				instances = append(instances, tt.third)
			}
			svc.instanceStore = newOrderedInstanceStore(instances...)
			svc.backendPool = fsops.NewPool(svc.instanceStore, local.NewBackend())

			result := svc.BuildCrossMatchSets(t.Context(), 1, needs)
			require.NoError(t, result.Err)
			require.Equal(t, shared, result.OtherInstanceShared)
			require.Equal(t, tt.wantUnknown, result.OtherInstanceSharedUnknown)
			require.Equal(t, tt.wantOffline, result.OfflineLocalInstances)
		})
	}
}

func TestFindDeleteMatchesFindsSharedFilesOnOtherInstances(t *testing.T) {
	t.Parallel()

	const (
		movie   = "Quiet.Coast.2020.1080p.BluRay.x264-GRP"
		linked  = "Silent.Shore.2021.1080p.BluRay.x264-GRP"
		pack    = "Harbor.Watch.S01.1080p.WEB.h264-GRP"
		episode = "Harbor.Watch.S01E01.1080p.WEB.h264-GRP"
	)
	dataDir, linkDir, mountDir := newSecondMountFixture(t, t.TempDir())
	require.NoError(t, os.Mkdir(filepath.Join(dataDir, pack), 0o755))
	write := func(name, data string) {
		require.NoError(t, os.WriteFile(filepath.Join(dataDir, name), []byte(data), 0o600))
	}
	write(movie+".mkv", "movie")
	write(linked+".mkv", "linked")
	require.NoError(t, os.Link(filepath.Join(dataDir, linked+".mkv"), filepath.Join(linkDir, linked+".mkv")))
	write(pack+"/"+episode+".mkv", "ep01")
	write(pack+"/Harbor.Watch.S01E02.1080p.WEB.h264-GRP.mkv", "ep002")

	movieFiles := qbt.TorrentFiles{{Name: movie + ".mkv", Size: 5}}
	linkedFiles := qbt.TorrentFiles{{Name: linked + ".mkv", Size: 6}}
	packDir := filepath.Join(dataDir, pack)
	library := []crossMatchFixture{
		crossMatchTorrent(1, crossA, movie, dataDir, filepath.Join(dataDir, movie+".mkv"), movieFiles),
		crossMatchTorrent(1, crossB, linked, dataDir, filepath.Join(dataDir, linked+".mkv"), linkedFiles),
		crossMatchTorrent(1, crossC, pack, dataDir, packDir, qbt.TorrentFiles{
			{Name: pack + "/" + episode + ".mkv", Size: 4},
			{Name: pack + "/Harbor.Watch.S01E02.1080p.WEB.h264-GRP.mkv", Size: 5},
		}),
		crossMatchTorrent(2, crossD, movie, dataDir, filepath.Join(dataDir, movie+".mkv"), movieFiles),
		crossMatchTorrent(2, crossE, movie, mountDir, filepath.Join(mountDir, movie+".mkv"), movieFiles),
		crossMatchTorrent(2, crossF, linked, dataDir, filepath.Join(dataDir, linked+".mkv"), linkedFiles),
		crossMatchTorrent(2, crossG, linked, linkDir, filepath.Join(linkDir, linked+".mkv"), linkedFiles),
		crossMatchTorrent(2, crossH, episode, packDir, filepath.Join(packDir, episode+".mkv"),
			qbt.TorrentFiles{{Name: episode + ".mkv", Size: 4}}),
		crossMatchTorrent(3, crossI, movie, dataDir, filepath.Join(dataDir, movie+".mkv"), movieFiles),
	}
	for i := range library {
		library[i] = withTotalSize(library[i])
	}
	instances := []*models.Instance{
		{ID: 1, Name: "home", IsActive: true, HasLocalFilesystemAccess: true},
		{ID: 2, Name: "second", IsActive: true, HasLocalFilesystemAccess: true},
		{ID: 3, Name: "box", IsActive: true, SSHHost: "box.example.invalid", SSHKeyEncrypted: "enc-key",
			SSHHostKeyEncrypted: "enc-hostkey", SSHTier: models.SSHTierExec},
	}
	shared := map[string]string{
		"2/" + crossD: matchTypeContentPath,
		"2/" + crossE: matchTypeContentPath,
		"2/" + crossF: matchTypeContentPath,
		"2/" + crossH: matchTypeContentPath,
	}

	for _, tt := range []struct {
		name          string
		extra         []*models.Instance
		selection     map[int][]string
		wantMatches   map[string]string
		wantUnchecked []UncheckedInstance
	}{
		{
			name:          "two local instances",
			selection:     map[int][]string{1: {crossA, crossB, crossC}},
			wantMatches:   shared,
			wantUnchecked: []UncheckedInstance{},
		},
		{
			name: "offline local instance",
			extra: []*models.Instance{
				{ID: 4, Name: "offline", IsActive: true, HasLocalFilesystemAccess: true},
			},
			selection:     map[int][]string{1: {crossA, crossB, crossC}},
			wantMatches:   shared,
			wantUnchecked: []UncheckedInstance{{InstanceID: 4, InstanceName: "offline", Reason: UncheckedOffline}},
		},
		{
			name: "turned-off instances",
			extra: []*models.Instance{
				{ID: 5, Name: "off-local", HasLocalFilesystemAccess: true},
				{ID: 6, Name: "off-api-only"},
			},
			selection:     map[int][]string{1: {crossA, crossB, crossC}},
			wantMatches:   shared,
			wantUnchecked: []UncheckedInstance{{InstanceID: 5, InstanceName: "off-local", Reason: UncheckedDisabled}},
		},
		{
			name:          "selection on both instances",
			selection:     map[int][]string{1: {crossA}, 2: {crossD, crossE}},
			wantMatches:   map[string]string{},
			wantUnchecked: []UncheckedInstance{},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			svc, sm := deleteMatchService(t, library...)
			svc.syncManager = &failingPeerSyncManager{tierSyncManager: sm, failInstanceID: 4}
			svc.instanceStore = newOrderedInstanceStore(slices.Concat(instances, tt.extra)...)
			svc.backendPool = fsops.NewPool(svc.instanceStore, local.NewBackend())

			response, err := svc.FindDeleteMatches(t.Context(), tt.selection)
			require.NoError(t, err)
			require.Equal(t, tt.wantMatches, tabTiers(response.Matches))
			require.Len(t, response.Matches, len(tt.wantMatches), "a match is listed twice")
			require.Equal(t, tt.wantUnchecked, response.Unchecked)
		})
	}
}
