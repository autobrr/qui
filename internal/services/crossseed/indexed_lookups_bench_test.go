// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"net/http"
	"net/http/httptest"
	"runtime"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	internalqb "github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/biglib"
)

const benchLibrarySize = 50_000

func benchQuietLogs(b *testing.B) {
	b.Helper()
	previous := zerolog.GlobalLevel()
	zerolog.SetGlobalLevel(zerolog.InfoLevel)
	b.Cleanup(func() { zerolog.SetGlobalLevel(previous) })
}

func benchPrefilterSourceFiles(name string, count int, totalSize int64) qbt.TorrentFiles {
	files := make(qbt.TorrentFiles, 0, count+1)
	perFile := totalSize / int64(count)
	rem := totalSize - perFile*int64(count)
	for i := range count {
		size := perFile
		if i == 0 {
			size += rem
		}
		files = append(files, qbt.TorrentFile{
			Name: fmt.Sprintf("%s/%s.part%02d.mkv", name, name, i+1),
			Size: size,
		})
	}
	files = append(files, qbt.TorrentFile{Name: name + "/" + name + ".nfo", Size: 1024})
	return files
}

type benchHeldSyncs struct {
	qbittorrentSync
	owner *syncowner.Owner
	sink  internalqb.SyncEventSink
}

func (s *benchHeldSyncs) GetSyncOwner(context.Context, int) (*syncowner.Owner, error) {
	return s.owner, nil
}

func (s *benchHeldSyncs) AddSyncEventSink(sink internalqb.SyncEventSink) {
	s.sink = sink
}

func (s *benchHeldSyncs) InstanceSnapshot(context.Context, int) *qbt.SyncSnapshot {
	return s.owner.SnapshotUnchecked()
}

func (s *benchHeldSyncs) ListSnapshot(_ int, snapshot *qbt.SyncSnapshot) []*qbt.Torrent {
	return snapshot.Torrents()
}

func (s *benchHeldSyncs) ListedLookup(_ int, snapshot *qbt.SyncSnapshot) func(hash string) (*qbt.Torrent, bool) {
	return snapshot.Torrent
}

func (s *benchHeldSyncs) CopyGroups() *internalqb.CopyGroups {
	return nil
}

func startBenchHeldTitles(b *testing.B, svc *Service, instanceID int, torrents []qbt.Torrent) {
	b.Helper()
	byHash := make(map[string]qbt.Torrent, len(torrents))
	for _, torrent := range torrents {
		byHash[torrent.Hash] = torrent
	}
	payload, err := json.Marshal(heldMainData{Rid: 1, FullUpdate: true, Torrents: byHash})
	require.NoError(b, err)

	syncs := &benchHeldSyncs{qbittorrentSync: svc.syncManager}
	client := qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid"}).
		WithHTTPClient(&http.Client{Transport: testutil.RoundTripFunc(func(*http.Request) (*http.Response, error) {
			rec := httptest.NewRecorder()
			_, writeErr := rec.Write(payload)
			return rec.Result(), writeErr
		})})
	options := qbt.DefaultSyncOptions()
	options.OnSyncUpdate = func(update qbt.SyncUpdate) {
		if syncs.sink != nil {
			syncs.sink.HandleSyncUpdate(instanceID, update)
		}
	}
	syncs.owner = syncowner.New(client, options)
	require.NoError(b, syncs.owner.Sync(b.Context()))

	svc.syncManager = syncs
	svc.StartHeldTitles(b.Context(), syncs, syncs, nil)
	for spins := 0; svc.heldTitles.buildsPending(); spins++ {
		if spins == heldFakeBuildSpins {
			b.Fatal(errHeldFakeNotBuilt)
		}
		runtime.Gosched()
	}
}

func BenchmarkContentPrefilter50k(b *testing.B) {
	benchQuietLogs(b)
	const instanceID = 1
	torrents := biglib.Torrents(benchLibrarySize)
	source := torrents[500]
	sourceFiles := benchPrefilterSourceFiles(source.Name, 12, source.TotalSize)
	filesByHash := map[string]qbt.TorrentFiles{
		source.Hash: sourceFiles,
	}
	for _, torrent := range torrents {
		if torrent.Name == source.Name && torrent.Hash != source.Hash {
			filesByHash[torrent.Hash] = sourceFiles
		}
	}
	instance := &models.Instance{ID: instanceID, Name: "primary", IsActive: true}
	views := buildCrossInstanceViews(instance, torrents)

	b.Run("collect_without_held_titles", func(b *testing.B) {
		svc := testService(b, Parts{
			Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instanceID: instance}},
			Sync:      newFakeSyncManager(instance, torrents, filesByHash),
		})
		sourceRelease := svc.releaseCache.Parse(source.Name)
		sourceRead := namedRelease{release: sourceRelease, rawName: source.Name}
		reads := svc.readLocalTorrents(b.Context(), instanceID, viewTorrents(views))

		b.ReportAllocs()
		for b.Loop() {
			candidates := svc.collectContentPrefilterCandidates(instanceID, source.Hash, &source, sourceRead, sourceFiles, views, reads)
			if len(candidates) == 0 {
				b.Fatal("expected matching candidates")
			}
		}
	})

	b.Run("find_with_held_titles", func(b *testing.B) {
		svc := testService(b, Parts{
			Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instanceID: instance}},
			Sync:      newFakeSyncManager(instance, torrents, filesByHash),
		})
		startBenchHeldTitles(b, svc, instanceID, torrents)
		sourceRelease := svc.releaseCache.Parse(source.Name)

		b.ReportAllocs()
		for b.Loop() {
			matched, _, _, err := svc.findLayoutAwareContentPrefilterMatches(b.Context(), instanceID, source.Hash, &source, sourceRelease, views)
			if err != nil || len(matched) == 0 {
				b.Fatalf("expected matches, got %d err=%v", len(matched), err)
			}
		}
	})
}

func BenchmarkRSSAutomationSnapshot50k(b *testing.B) {
	benchQuietLogs(b)
	const instanceID = 1
	torrents := biglib.Torrents(benchLibrarySize)
	filesByHash := map[string]qbt.TorrentFiles{}
	hit := torrents[1234]
	filesByHash[hit.Hash] = qbt.TorrentFiles{{Name: hit.Name + ".mkv", Size: hit.TotalSize}}
	sizeHit := torrents[2345]
	filesByHash[sizeHit.Hash] = qbt.TorrentFiles{{Name: sizeHit.Name + ".mkv", Size: sizeHit.TotalSize}}
	instance := &models.Instance{ID: instanceID, Name: "primary", IsActive: true}
	settings := &models.CrossSeedAutomationSettings{TargetInstanceIDs: []int{instanceID}}

	svc := testService(b, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instanceID: instance}},
		Sync:      newFakeSyncManager(instance, torrents, filesByHash),
		Settings:  fixedSettings{settings: settings},
	})

	feedItems := make([]jackett.SearchResult, 0, 50)
	for i := range 48 {
		feedItems = append(feedItems, jackett.SearchResult{
			Title: fmt.Sprintf("Unmatched.Horizon.%03d.S02E%02d.1080p.WEB-DL.DDP5.1.H.264-NOPE", i, i%20+1),
			Size:  int64(999_000_000 + i*17),
		})
	}
	feedItems = append(feedItems,
		jackett.SearchResult{Title: hit.Name, Size: hit.TotalSize},
		jackett.SearchResult{Title: fmt.Sprintf("Different.Codec.S01E01.1080p.WEB-DL.H.265-GRP%d", 2345%50), Size: sizeHit.TotalSize},
	)

	b.Run("lookup_50_feed_items", func(b *testing.B) {
		snapshots := svc.buildAutomationSnapshots(b.Context(), settings.TargetInstanceIDs, settings)
		autoCtx := &automationContext{snapshots: snapshots}
		b.ReportAllocs()
		for b.Loop() {
			found := 0
			for _, item := range feedItems {
				resp, err := svc.candidates.find(b.Context(), &FindCandidatesRequest{
					TorrentName:       item.Title,
					TargetInstanceIDs: settings.TargetInstanceIDs,
				}, snapshots)
				if err != nil {
					b.Fatal(err)
				}
				if len(resp.Candidates) > 0 {
					found += len(resp.Candidates)
					continue
				}
				matches, err := svc.findRSSAnnouncementMatches(b.Context(), item, settings, autoCtx)
				if err != nil {
					b.Fatal(err)
				}
				found += len(matches)
			}
			if found == 0 {
				b.Fatal("expected at least one match")
			}
		}
	})

	b.Run("build_snapshot", func(b *testing.B) {
		kept := biglib.KeptBytes(3, func() any {
			return svc.buildAutomationSnapshots(b.Context(), settings.TargetInstanceIDs, settings)
		})
		b.ReportAllocs()
		for b.Loop() {
			snapshots := svc.buildAutomationSnapshots(b.Context(), settings.TargetInstanceIDs, settings)
			if snapshots == nil || len(snapshots.torrents[instanceID]) != benchLibrarySize {
				b.Fatal("unexpected snapshot size")
			}
		}
		b.ReportMetric(float64(kept), "kept-B")
	})
}

func BenchmarkAutobrrApplyAnnouncement50k(b *testing.B) {
	benchQuietLogs(b)
	const instanceID = 1
	torrents := biglib.Torrents(benchLibrarySize)
	hit := torrents[500]
	instance := &models.Instance{ID: instanceID, Name: "primary", IsActive: true}
	settings := models.DefaultCrossSeedAutomationSettings()
	svc := testService(b, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instanceID: instance}},
		Sync:      newFakeSyncManager(instance, torrents, map[string]qbt.TorrentFiles{hit.Hash: {{Name: hit.Name + ".mkv", Size: hit.TotalSize}}}),
		Settings:  fixedSettings{settings: settings},
	})
	startBenchHeldTitles(b, svc, instanceID, torrents)
	instances := []*models.Instance{instance}
	req := &CrossSeedRequest{TargetInstanceIDs: []int{instanceID}}

	missCandidate := svc.matcher().readName("Unmatched.Horizon.2026.1080p.WEB-DL.DDP5.1.H.264-NOPE")
	hitCandidate := svc.matcher().readName(hit.Name)

	b.Run("miss", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			matches := svc.findAutobrrAnnouncementMatches(b.Context(), missCandidate, 999_123_456, instances, req, settings)
			if len(matches) != 0 {
				b.Fatalf("expected 0 matches, got %d", len(matches))
			}
		}
	})

	b.Run("hit", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			matches := svc.findAutobrrAnnouncementMatches(b.Context(), hitCandidate, hit.TotalSize, instances, req, settings)
			if len(matches) == 0 {
				b.Fatal("expected matches")
			}
		}
	})
}
