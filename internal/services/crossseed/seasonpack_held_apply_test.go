// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/services/arr"
)

type packApplyService struct {
	packService
	adds *adderFake
}

func (r *packRig) applying(backend fsops.Backend) *packApplyService {
	r.t.Helper()
	if backend == nil {
		backend = local.NewBackend()
	}
	spy := &spyARRLookupService{}
	adds := &adderFake{serviceSync: r.syncs}
	svc := testService(r.t, Parts{
		Instances:      r.store,
		Sync:           adds,
		Blocklist:      r.blocklist,
		CrossSeedStore: r.crossSeedStore,
		Settings:       r,
		Arr:            spy,
		BackendPool:    fsops.NewPool(r.store, backend),
	})
	return &packApplyService{packService: newPackService(svc, spy), adds: adds}
}

func (r *packRig) applyingHeld(backend fsops.Backend, sources ...AlternateTitleSource) *packApplyService {
	r.t.Helper()
	svc := r.applying(backend)
	svc.StartHeldTitles(r.t.Context(), r.syncs, r.sinks, sources)
	r.waitReady(svc.Service)
	return svc
}

func (p *packApplyService) apply(t *testing.T, name, torrentData string) *SeasonPackApplyResponse {
	t.Helper()
	resp, err := p.ApplySeasonPackWebhook(t.Context(), &SeasonPackApplyRequest{TorrentName: name, TorrentData: torrentData})
	require.NoError(t, err)
	return resp
}

func (r *packRig) takeLinked(t *testing.T) []string {
	t.Helper()
	media, err := os.ReadDir(r.media)
	require.NoError(t, err)
	var sources []string
	err = filepath.WalkDir(r.links, func(path string, entry os.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		link, err := os.Stat(path)
		require.NoError(t, err)
		for _, file := range media {
			source := filepath.Join(r.media, file.Name())
			if info, err := os.Stat(source); err == nil && os.SameFile(info, link) {
				sources = append(sources, source)
			}
		}
		return nil
	})
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	require.NoError(t, err)
	if info, err := os.Stat(r.links); err == nil && info.IsDir() {
		require.NoError(t, os.RemoveAll(r.links))
	}
	return sources
}

func packLibraryOnDisk(t *testing.T, root string, torrents []qbt.Torrent) *heldLibrary {
	t.Helper()
	media := filepath.Join(root, "media")
	require.NoError(t, os.MkdirAll(media, 0o755))
	files := map[string]qbt.TorrentFiles{}
	for i := range torrents {
		file := torrents[i].Name + ".mkv"
		torrents[i].SavePath = media
		torrents[i].ContentPath = filepath.Join(media, file)
		require.NoError(t, os.WriteFile(torrents[i].ContentPath, nil, 0o600))
		files[torrents[i].Hash] = qbt.TorrentFiles{{Name: file, Size: torrents[i].Size}}
	}
	return serveHeldLibrary(t, torrents, files)
}

func TestSeasonPackApplyEndsAsWithTheFullScan(t *testing.T) {
	pack := packOf(t, packShow, packShowEpisode, 1, 2, 3, 4)
	torrents := packTorrents('1', packShowEpisode, 1, 2, 3, 4)
	for _, tt := range []struct {
		name    string
		held    []qbt.Torrent
		torrent string
		backend fsops.Backend
		set     func(*testing.T, *packRig, *packApplyService)
		reason  string
		applied bool
		blocked bool
	}{
		{name: "applied", held: torrents, applied: true},
		{name: "invalid torrent", held: torrents, torrent: undecodableTorrent(), reason: "invalid_torrent"},
		{name: "blocked", held: torrents, reason: "blocked", blocked: true},
		{name: "already exists", held: torrents, reason: "already_exists", set: func(_ *testing.T, _ *packRig, svc *packApplyService) {
			svc.adds.existing = &qbt.Torrent{Hash: heldHash('9', 1)}
		}},
		{name: "coverage check failed", held: torrents, reason: "coverage_check_failed", set: func(_ *testing.T, _ *packRig, svc *packApplyService) {
			svc.syncManager = unreachableInstance{qbittorrentSync: svc.syncManager, id: 1}
		}},
		{name: "drifted", held: torrents[:2], reason: "drifted"},
		{name: "drifted with nothing held", reason: "drifted"},
		{name: "layout mismatch", held: torrents, reason: "layout_mismatch", set: func(t *testing.T, r *packRig, _ *packApplyService) {
			r.links = filepath.Join(t.TempDir(), "file")
			require.NoError(t, os.WriteFile(r.links, nil, 0o600))
			r.linkTo(1)
		}},
		{name: "link failed", held: torrents, reason: "link_failed", backend: &faultyLinkBackend{Backend: local.NewBackend(), createErr: errors.New("no space left")}},
		{name: "skipped recheck", held: torrents[:3], reason: "skipped_recheck", set: func(_ *testing.T, r *packRig, _ *packApplyService) {
			r.settings.SkipRecheck = true
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := t.TempDir()
			rig := newPackRig(t, root, packLibraryOnDisk(t, root, append(packTorrents('2', packNotHeldFile, 1), tt.held...)))
			if tt.blocked {
				rig.blocklist = blocklistWithPack(t, pack)
			}
			full, held := rig.applying(tt.backend), rig.applyingHeld(tt.backend)
			torrent := pack
			if tt.torrent != "" {
				torrent = tt.torrent
			}
			if tt.set != nil {
				tt.set(t, rig, full)
				tt.set(t, rig, held)
			}

			want := full.apply(t, packShow, torrent)
			fullLinked := rig.takeLinked(t)
			got := held.apply(t, packShow, torrent)

			require.Equal(t, tt.applied, got.Applied, got.Message)
			require.Equal(t, tt.reason, got.Reason, got.Message)
			require.Equal(t, want, got)
			require.Equal(t, full.takeRuns(), held.takeRuns())
			require.ElementsMatch(t, fullLinked, rig.takeLinked(t))
			require.Equal(t, full.adds.added, held.adds.added)
			require.Equal(t, full.sonarr.seasonCalls, held.sonarr.seasonCalls)
		})
	}
}

func packAliasSources() []string {
	names := make([]string, 4)
	for i := range names {
		names[i] = fmt.Sprintf(packAliasedLocal, i+1) + ".mkv"
	}
	return names
}

func requireLinked(t *testing.T, rig *packRig, files []string) {
	t.Helper()
	linked := rig.takeLinked(t)
	for i := range linked {
		linked[i] = filepath.Base(linked[i])
	}
	require.ElementsMatch(t, files, linked)
}

func TestSeasonPackApplyLinksWhatTheCheckCountsThroughAnAlternateTitle(t *testing.T) {
	pack := packOf(t, packAliased, packAliasedFile, 1, 2, 3, 4)
	for name, set := range map[string]func(*spyARRLookupService){
		"Sonarr up": func(s *spyARRLookupService) {
			s.seasonResult = &arr.SeasonEpisodeTotalResult{TotalEpisodes: 4, Titles: []string{"Vinterhagen", "Winter Orchard"}}
		},
		"Sonarr down": func(s *spyARRLookupService) { s.err = errors.New("Sonarr does not answer") },
	} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			rig := newPackRig(t, root, packLibraryOnDisk(t, root, packTorrents('4', packAliasedLocal, 1, 2, 3, 4)))
			held := rig.applyingHeld(nil, packAliasSource())
			requireAlternateTitles(t, held.Service, packAliasedKey)
			set(held.sonarr)

			require.True(t, held.check(t, packAliased, pack).Ready)
			resp := held.apply(t, packAliased, pack)

			require.True(t, resp.Applied, resp.Message)
			require.Equal(t, 4, resp.MatchedEpisodes)
			requireLinked(t, rig, packAliasSources())
		})
	}
}

type rebuildsBeforeAssembly struct {
	qbittorrentSync

	svc   *Service
	calls *int
}

func (r rebuildsBeforeAssembly) GetSyncOwner(ctx context.Context, instanceID int) (*syncowner.Owner, error) {
	if *r.calls++; *r.calls == 2 {
		h := r.svc.heldTitles
		h.mu.Lock()
		h.instances[instanceID].needsBuild = true
		h.mu.Unlock()
	}
	return r.qbittorrentSync.GetSyncOwner(ctx, instanceID)
}

func TestSeasonPackApplySurvivesARebuildBetweenCoverageAndAssembly(t *testing.T) {
	for _, tt := range []struct{ name, local, pack, file string }{
		{"own title", packShowEpisode, packShow, packShowEpisode},
		{"alternate title", packAliasedLocal, packAliased, packAliasedFile},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root := t.TempDir()
			rig := newPackRig(t, root, packLibraryOnDisk(t, root, packTorrents('4', tt.local, 1, 2, 3, 4)))
			held := rig.applyingHeld(nil, packAliasSource())
			if tt.local == packAliasedLocal {
				requireAlternateTitles(t, held.Service, packAliasedKey)
			}
			calls := 0
			held.syncManager = rebuildsBeforeAssembly{held.syncManager, held.Service, &calls}

			resp := held.apply(t, tt.pack, packOf(t, tt.pack, tt.file, 1, 2, 3, 4))

			require.True(t, resp.Applied, "%s: %s", resp.Reason, resp.Message)
			require.Equal(t, 2, calls)
			require.Len(t, rig.takeLinked(t), 4)
		})
	}
}

func TestSeasonPackApplyAssemblesWhileABlockedInstanceRebuilds(t *testing.T) {
	root := t.TempDir()
	rig := newPackRig(t, root,
		packLibraryOnDisk(t, root, packTorrents('4', packAliasedLocal, 1, 2, 3, 4)),
		packLibraryOnDisk(t, root, packTorrents('2', packNotHeldFile, 1)))
	rig.blocklist = models.NewCrossSeedBlocklistStore(rig.db)
	held := rig.applyingHeld(nil, packAliasSource())
	requireAlternateTitles(t, held.Service, packAliasedKey)
	held.sonarr.err = errors.New("Sonarr does not answer")
	pack := packOf(t, packAliased, packAliasedFile, 1, 2, 3, 4)
	torrentBytes, err := base64.StdEncoding.DecodeString(pack)
	require.NoError(t, err)
	meta, err := ParseTorrentMetadataWithInfo(torrentBytes)
	require.NoError(t, err)
	_, err = held.blocklistStore.Upsert(t.Context(), 2, meta.HashV1, "", models.BlockedTorrent{})
	require.NoError(t, err)
	held.heldTitles.mu.Lock()
	held.heldTitles.instances[2].needsBuild = true
	held.heldTitles.mu.Unlock()

	resp := held.apply(t, packAliased, pack)

	require.True(t, resp.Applied, "%s: %s", resp.Reason, resp.Message)
	require.Equal(t, 1, resp.InstanceID)
	requireLinked(t, rig, packAliasSources())
}
