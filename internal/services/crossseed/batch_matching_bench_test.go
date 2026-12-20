// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/stringutils"
)

func benchCrossMatchService(b *testing.B, pairs int, extraFile, sharedFolder bool) *Service {
	b.Helper()
	root := b.TempDir()
	sm := &tierSyncManager{
		files:      make(map[string]qbt.TorrentFiles),
		candidates: make(map[int][]qbittorrent.CrossInstanceTorrentView),
	}
	for i := range pairs {
		name := fmt.Sprintf("Harbor.Watch.S01E%03d.1080p.WEB.h264-GRP", i)
		fileName := name + ".mkv"
		sourceDir := filepath.Join(root, "a", name)
		candidateDir := filepath.Join(root, "b", name)
		require.NoError(b, os.MkdirAll(sourceDir, 0o755))
		require.NoError(b, os.MkdirAll(candidateDir, 0o755))
		require.NoError(b, os.WriteFile(filepath.Join(sourceDir, fileName), []byte("data"), 0o600))
		require.NoError(b, os.Link(filepath.Join(sourceDir, fileName), filepath.Join(candidateDir, fileName)))

		sourceHash, candidateHash := fmt.Sprintf("a%039d", i), fmt.Sprintf("b%039d", i)
		sm.files[sourceHash] = qbt.TorrentFiles{{Name: fileName, Size: 4}}
		sm.files[candidateHash] = qbt.TorrentFiles{{Name: fileName, Size: 4}}
		if sharedFolder {
			candidateDir = sourceDir
			sm.files[sourceHash] = append(sm.files[sourceHash], qbt.TorrentFile{Name: name + ".nfo", Size: 1})
			sm.files[candidateHash] = sm.files[sourceHash]
		}
		if extraFile {
			sm.files[candidateHash] = append(sm.files[candidateHash], qbt.TorrentFile{Name: "Menu.m2ts", Size: 9})
		}
		sm.candidates[1] = append(sm.candidates[1],
			crossMatchTorrent(1, sourceHash, name, sourceDir, filepath.Join(sourceDir, fileName), nil).view,
			crossMatchTorrent(1, candidateHash, name, candidateDir, candidateDir, nil).view,
		)
	}
	svc := hardlinkTestService(b, nil)
	svc.syncManager = sm
	svc.instanceStore = newOrderedInstanceStore(&models.Instance{ID: 1, Name: "local", IsActive: true, HasLocalFilesystemAccess: true})
	return svc
}

func BenchmarkBuildCrossMatchSets(b *testing.B) {
	previousLevel := zerolog.GlobalLevel()
	zerolog.SetGlobalLevel(zerolog.InfoLevel)
	b.Cleanup(func() { zerolog.SetGlobalLevel(previousLevel) })
	for _, tc := range []struct {
		name         string
		extraFile    bool
		sharedFolder bool
	}{
		{"sizes pair", false, false},
		{"hardlink check", true, false},
		{"shared folder", false, true},
	} {
		b.Run(tc.name, func(b *testing.B) {
			svc := benchCrossMatchService(b, 500, tc.extraFile, tc.sharedFolder)
			needs := CrossMatchNeeds{SameExists: true, SameContent: tc.sharedFolder}
			b.ReportAllocs()
			for b.Loop() {
				result := svc.BuildCrossMatchSets(b.Context(), 1, needs)
				if len(result.SameInstanceExists) != 1000 {
					b.Fatalf("matched %d torrents, want 1000", len(result.SameInstanceExists))
				}
				if tc.sharedFolder && len(result.SameInstanceContentByHash) != 1000 {
					b.Fatalf("linked %d torrents by path, want 1000", len(result.SameInstanceContentByHash))
				}
			}
		})
	}
}

func benchCopyGroupInput() (map[int][]qbittorrent.CrossInstanceTorrentView, map[int]map[string]qbt.TorrentFiles) {
	torrents := make(map[int][]qbittorrent.CrossInstanceTorrentView)
	files := map[int]map[string]qbt.TorrentFiles{1: {}, 2: {}}
	for r := range 2000 {
		var name string
		var list qbt.TorrentFiles
		if r%3 == 0 {
			name = fmt.Sprintf("Harbor.Watch.%04d.S01.2160p.WEB-DL.DV.HDR.H.265-GRP", r)
			for e := range 15 {
				list = append(list, qbt.TorrentFile{Name: fmt.Sprintf("%s/Harbor.Watch.%04d.S01E%02d.2160p.WEB-DL.DV.HDR.H.265-GRP.mkv", name, r, e+1), Size: int64(1_000_000 + r*100 + e)})
			}
		} else {
			name = fmt.Sprintf("Quiet.Harbor.%04d.2019.1080p.BluRay.x264-GRP", r)
			list = qbt.TorrentFiles{{Name: name + "/" + name + ".mkv", Size: int64(5000 + r)}}
		}
		list = append(list, qbt.TorrentFile{Name: name + "/" + name + ".nfo", Size: 10})
		for c, instanceID := range []int{1, 1, 2} {
			hash := fmt.Sprintf("%c%039d", 'a'+c, r)
			savePath := fmt.Sprintf("/data/%c", 'a'+c)
			torrents[instanceID] = append(torrents[instanceID], qbittorrent.CrossInstanceTorrentView{
				TorrentView: &qbittorrent.TorrentView{Torrent: &qbt.Torrent{
					Hash: hash, Name: name, SavePath: savePath, ContentPath: savePath + "/" + name,
					Size: sourceFilesTotalSize(list), AddedOn: int64(r*3 + c),
				}},
				InstanceID: instanceID,
			})
			files[instanceID][hash] = list
		}
	}
	return torrents, files
}

func BenchmarkFindCopyGroups(b *testing.B) {
	previousLevel := zerolog.GlobalLevel()
	zerolog.SetGlobalLevel(zerolog.InfoLevel)
	b.Cleanup(func() { zerolog.SetGlobalLevel(previousLevel) })
	torrents, files := benchCopyGroupInput()
	key := make([]byte, 32)
	run := func(b *testing.B, svc *Service) {
		groups, _, err := svc.FindCopyGroups(b.Context(), torrents, heldCopyGroupFiles(files, nil), nil, nil, key)
		if err != nil || len(groups) != 2000 {
			b.Fatalf("found %d groups, err %v, want 2000", len(groups), err)
		}
	}
	b.Run("warm parser", func(b *testing.B) {
		svc := newTestService(b)
		run(b, svc)
		b.ReportAllocs()
		for b.Loop() {
			run(b, svc)
		}
	})
	b.Run("cold parser", func(b *testing.B) {
		svc := newTestService(b)
		warmCache, warmNormalizer := svc.releaseCache, svc.stringNormalizer
		b.ReportAllocs()
		for b.Loop() {
			svc.releaseCache, svc.stringNormalizer = NewReleaseCache(), stringutils.NewDefaultNormalizer()
			run(b, svc)
			svc.releaseCache.Close()
			svc.stringNormalizer.Close()
		}
		svc.releaseCache, svc.stringNormalizer = warmCache, warmNormalizer
	})
}

func BenchmarkFindCopyGroupsIncremental(b *testing.B) {
	previousLevel := zerolog.GlobalLevel()
	zerolog.SetGlobalLevel(zerolog.InfoLevel)
	b.Cleanup(func() { zerolog.SetGlobalLevel(previousLevel) })
	torrents, files := benchCopyGroupInput()
	key := make([]byte, 32)
	svc := newTestService(b)
	_, baseLinks, err := svc.FindCopyGroups(b.Context(), torrents, heldCopyGroupFiles(files, nil), nil, nil, key)
	require.NoError(b, err)

	changedName := "Quiet.Harbor.0001.2019.1080p.BluRay.x264-GRP"
	changedHash := "d" + fmt.Sprintf("%039d", 1)
	changedFiles := qbt.TorrentFiles{
		{Name: changedName + "/" + changedName + ".mkv", Size: 5001},
		{Name: changedName + "/" + changedName + ".nfo", Size: 10},
	}
	torrents[1] = append(torrents[1], qbittorrent.CrossInstanceTorrentView{
		TorrentView: &qbittorrent.TorrentView{Torrent: &qbt.Torrent{
			Hash: changedHash, Name: changedName, SavePath: "/data/d", ContentPath: "/data/d/" + changedName,
			Size: sourceFilesTotalSize(changedFiles), AddedOn: 999999,
		}},
		InstanceID: 1,
	})
	files[1][changedHash] = changedFiles
	read := heldCopyGroupFiles(files, nil)

	b.ReportAllocs()
	for b.Loop() {
		groups, _, err := svc.FindCopyGroups(b.Context(), torrents, read, baseLinks, nil, key)
		if err != nil || len(groups) != 2000 {
			b.Fatalf("found %d groups, err %v, want 2000", len(groups), err)
		}
	}
}

func BenchmarkFindCopyGroupsSliced(b *testing.B) {
	previousLevel := zerolog.GlobalLevel()
	zerolog.SetGlobalLevel(zerolog.InfoLevel)
	b.Cleanup(func() { zerolog.SetGlobalLevel(previousLevel) })
	torrents, files := benchCopyGroupInput()
	key := make([]byte, 32)
	svc := newTestService(b)
	read := heldCopyGroupFiles(files, nil)
	_, _, err := svc.FindCopyGroups(b.Context(), torrents, read, nil, nil, key)
	require.NoError(b, err)
	job := &copyGroupsJob{svc: svc, key: key, sliceFrom: 1000}

	b.ReportAllocs()
	for b.Loop() {
		groups, _, err := job.findInSlices(b.Context(), torrents, read, nil, nil, func() {})
		if err != nil || len(groups) != 2000 {
			b.Fatalf("found %d groups, err %v, want 2000", len(groups), err)
		}
	}
}
