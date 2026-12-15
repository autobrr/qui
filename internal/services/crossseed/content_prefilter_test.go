// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	internalqb "github.com/autobrr/qui/internal/qbittorrent"
)

func referenceContentPrefilterCandidates(
	s *Service,
	instanceID int,
	sourceHash string,
	sourceTorrent *qbt.Torrent,
	sourceRead namedRelease,
	sourceFiles qbt.TorrentFiles,
	instanceTorrents []internalqb.CrossInstanceTorrentView,
	reads localReads,
) []string {
	m := s.matcher()
	normalizer := m.normalizer()
	var hashes []string
	for _, view := range instanceTorrents {
		if view.TorrentView == nil || view.Torrent == nil {
			continue
		}
		if view.InstanceID == instanceID && contentPrefilterMatchesSourceHash(
			parseHashes(sourceHash, sourceTorrent.Hash, sourceTorrent.InfohashV1, sourceTorrent.InfohashV2),
			view.Torrent,
		) {
			continue
		}
		existing := reads.read(m, view.InstanceID, view.Torrent)
		evidence := matchEvidence{SourceFiles: sourceFiles, CandidateSize: searchSourceSize(view.Torrent)}
		matched := m.matchVerdict(sourceRead, existing, evidence, contentPrefilterPolicy).Matched
		if !matched {
			if name := contentPrefilterLargestUsableFileName(sourceFiles, normalizer); name != "" {
				base := fileBaseName(name)
				sourceFile := namedRelease{release: m.parseFileRelease(base), rawName: base}
				matched = m.matchVerdict(sourceFile, existing, evidence, contentPrefilterPolicy).Matched
			}
		}
		if matched {
			hashes = append(hashes, view.Hash)
		}
	}
	slices.Sort(hashes)
	return hashes
}

func sortedPrefilterMatchedHashes(matches []contentPrefilterMatchedTorrent) []string {
	hashes := make([]string, len(matches))
	for i, match := range matches {
		hashes[i] = match.view.Hash
	}
	slices.Sort(hashes)
	return hashes
}

func TestContentPrefilterIndexedMatchesFullScan(t *testing.T) {
	t.Parallel()

	const instanceID = 1
	instance := &models.Instance{ID: instanceID, Name: "primary", IsActive: true}

	exactName := "Harbor.Signal.S01E05.1080p.WEB-DL.H.264-LUMA"
	exactSize := int64(2_000_000)

	akaSourceName := "Velvet Horizon AKA Samtener Horizont 2024 1080p BluRay x264-LUMA"
	akaCandidateName := "Samtener.Horizont.2024.1080p.BluRay.x264-LUMA"
	akaSize := int64(3_500_000)

	numeralSourceName := "Kaiju.Squad.100.II.1080p.WEB.H.264-LUMA"
	numeralCandidateName := "Kaiju.Squad.100.S02.1080p.WEB.H.264-LUMA"
	numeralSize := int64(4_000_000)

	fileFallbackSourceName := "OpaqueArchiveRelease-LUMA"
	fileFallbackInnerName := "Crimson.Orchard.2025.1080p.BluRay.x264-LUMA.mkv"
	fileFallbackCandidateName := "Crimson.Orchard.2025.1080p.BluRay.x264-LUMA"
	fileFallbackSize := int64(5_000_000)

	exactSizeCodecSource := "Silver.Tide.S02E03.1080p.WEB-DL.H.264-LUMA"
	exactSizeCodecCandidate := "Silver.Tide.S02E03.1080p.WEB-DL.H.265-LUMA"
	exactSizeCodecBytes := int64(6_123_456)

	folderFiles := seasonFolderFiles()
	folderSize := sourceFilesTotalSize(folderFiles)
	folderTorrent := seasonFolderTorrent(fakeHash("prefilter-folder"))
	folderTorrent.Size = folderSize
	folderTorrent.TotalSize = folderSize
	folderTorrent.Tracker = "https://tracker-folder.test/announce"
	folderSourceName := localReadsPack

	untitledName := "S01E07.1080p.WEB-DL.H.264-LUMA"
	untitledFile := "Harbor.Signal.S01E07.1080p.WEB-DL.H.264-LUMA.mkv"
	untitledFileSize := int64(2_500_000)
	untitledFileName := "S01E08.1080p.WEB-DL.H.264-LUMA.mkv"
	untitledFileFolder := "Harbor.Signal.S01E08.1080p.WEB-DL.H.264-LUMA"
	untitledFileFileSize := int64(2_600_000)

	torrents := make([]qbt.Torrent, 0, 44)
	torrents = append(torrents,
		qbt.Torrent{Hash: fakeHash("src-exact"), Name: exactName, Size: exactSize, TotalSize: exactSize, Progress: 1, Tracker: "https://t1.test/announce"},
		qbt.Torrent{Hash: fakeHash("cand-exact"), Name: exactName, Size: exactSize, TotalSize: exactSize, Progress: 1, Tracker: "https://t2.test/announce"},
		qbt.Torrent{Hash: fakeHash("src-aka"), Name: akaSourceName, Size: akaSize, TotalSize: akaSize, Progress: 1, Tracker: "https://t1.test/announce"},
		qbt.Torrent{Hash: fakeHash("cand-aka"), Name: akaCandidateName, Size: akaSize, TotalSize: akaSize, Progress: 1, Tracker: "https://t2.test/announce"},
		qbt.Torrent{Hash: fakeHash("src-numeral"), Name: numeralSourceName, Size: numeralSize, TotalSize: numeralSize, Progress: 1, Tracker: "https://t1.test/announce"},
		qbt.Torrent{Hash: fakeHash("cand-numeral"), Name: numeralCandidateName, Size: numeralSize, TotalSize: numeralSize, Progress: 1, Tracker: "https://t2.test/announce"},
		qbt.Torrent{Hash: fakeHash("src-file-fallback"), Name: fileFallbackSourceName, Size: fileFallbackSize, TotalSize: fileFallbackSize, Progress: 1, Tracker: "https://t1.test/announce"},
		qbt.Torrent{Hash: fakeHash("cand-file-fallback"), Name: fileFallbackCandidateName, Size: fileFallbackSize, TotalSize: fileFallbackSize, Progress: 1, Tracker: "https://t2.test/announce"},
		qbt.Torrent{Hash: fakeHash("src-size-codec"), Name: exactSizeCodecSource, Size: exactSizeCodecBytes, TotalSize: exactSizeCodecBytes, Progress: 1, Tracker: "https://t1.test/announce"},
		qbt.Torrent{Hash: fakeHash("cand-size-codec"), Name: exactSizeCodecCandidate, Size: exactSizeCodecBytes, TotalSize: exactSizeCodecBytes, Progress: 1, Tracker: "https://t2.test/announce"},
		qbt.Torrent{Hash: fakeHash("src-folder-pack"), Name: folderSourceName, Size: folderSize, TotalSize: folderSize, Progress: 1, Tracker: "https://t1.test/announce"},
		folderTorrent,
		qbt.Torrent{Hash: fakeHash("src-untitled"), Name: untitledName, Size: untitledFileSize + 100, TotalSize: untitledFileSize + 100, Progress: 1, Tracker: "https://t1.test/announce"},
		qbt.Torrent{Hash: fakeHash("cand-untitled"), Name: untitledName, Size: untitledFileSize, TotalSize: untitledFileSize, Progress: 1, Tracker: "https://t2.test/announce"},
		qbt.Torrent{Hash: fakeHash("src-untitled-file"), Name: untitledFileFolder, Size: untitledFileFileSize + 100, TotalSize: untitledFileFileSize + 100, Progress: 1, Tracker: "https://t1.test/announce"},
		qbt.Torrent{Hash: fakeHash("cand-untitled-file"), Name: untitledFileName, Size: untitledFileFileSize, TotalSize: untitledFileFileSize, Progress: 1, Tracker: "https://t2.test/announce"},
	)
	for i := range 30 {
		name := fmt.Sprintf("Noise.Show.%02d.S01E%02d.1080p.WEB-DL.H.264-NOISE", i, i%10+1)
		sz := int64(900_000 + i*1000)
		hash := fakeHash(fmt.Sprintf("noise-%d", i))
		torrents = append(torrents, qbt.Torrent{
			Hash: hash, Name: name, Size: sz, TotalSize: sz, Progress: 1, Tracker: "https://noise.test/announce",
		})
	}

	filesByHash := map[string]qbt.TorrentFiles{
		fakeHash("src-exact"):          {{Name: exactName + ".mkv", Size: exactSize}},
		fakeHash("cand-exact"):         {{Name: exactName + ".mkv", Size: exactSize}},
		fakeHash("src-aka"):            {{Name: akaCandidateName + ".mkv", Size: akaSize}},
		fakeHash("cand-aka"):           {{Name: akaCandidateName + ".mkv", Size: akaSize}},
		fakeHash("src-numeral"):        {{Name: numeralCandidateName + "/E01.mkv", Size: numeralSize / 2}, {Name: numeralCandidateName + "/E02.mkv", Size: numeralSize / 2}},
		fakeHash("cand-numeral"):       {{Name: numeralCandidateName + "/E01.mkv", Size: numeralSize / 2}, {Name: numeralCandidateName + "/E02.mkv", Size: numeralSize / 2}},
		fakeHash("src-file-fallback"):  {{Name: fileFallbackSourceName + "/" + fileFallbackInnerName, Size: fileFallbackSize}, {Name: fileFallbackSourceName + "/info.nfo", Size: 512}},
		fakeHash("cand-file-fallback"): {{Name: fileFallbackCandidateName + "/" + fileFallbackInnerName, Size: fileFallbackSize}},
		fakeHash("src-size-codec"):     {{Name: exactSizeCodecSource + ".mkv", Size: exactSizeCodecBytes}},
		fakeHash("cand-size-codec"):    {{Name: exactSizeCodecCandidate + ".mkv", Size: exactSizeCodecBytes}},
		fakeHash("src-folder-pack"):    folderFiles,
		folderTorrent.Hash:             folderFiles,
		fakeHash("src-untitled"):       {{Name: untitledName + "/" + untitledFile, Size: untitledFileSize}, {Name: untitledName + "/info.nfo", Size: 100}},
		fakeHash("cand-untitled"):      {{Name: untitledName + "/" + untitledFile, Size: untitledFileSize}},
		fakeHash("src-untitled-file"):  {{Name: untitledFileFolder + "/" + untitledFileName, Size: untitledFileFileSize}, {Name: untitledFileFolder + "/info.nfo", Size: 100}},
		fakeHash("cand-untitled-file"): {{Name: untitledFileName, Size: untitledFileFileSize}},
		fakeHash("noise-0"):            {{Name: "Noise.Show.00.S01E01.1080p.WEB-DL.H.264-NOISE.mkv", Size: 900_000}},
	}

	views := buildCrossInstanceViews(instance, torrents)

	svcFull := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instanceID: instance}},
		Sync:      newFakeSyncManager(instance, torrents, filesByHash),
	})
	svcHeld := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{instanceID: instance}},
		Sync:      newFakeSyncManager(instance, torrents, filesByHash),
	})
	startHeldTitlesOnFake(t, svcHeld)

	cases := []struct {
		name      string
		sourceIdx int
		wantHit   string
	}{
		{name: "exact title match", sourceIdx: 0, wantHit: fakeHash("cand-exact")},
		{name: "AKA alternate title", sourceIdx: 2, wantHit: fakeHash("cand-aka")},
		{name: "roman numeral season", sourceIdx: 4, wantHit: fakeHash("cand-numeral")},
		{name: "sourceFile fallback", sourceIdx: 6, wantHit: fakeHash("cand-file-fallback")},
		{name: "exact size codec fallback", sourceIdx: 8, wantHit: fakeHash("cand-size-codec")},
		{name: "waiting season folder before memo", sourceIdx: 10, wantHit: folderTorrent.Hash},
		{name: "season folder after memo", sourceIdx: 10, wantHit: folderTorrent.Hash},
		{name: "untitled name with a titled file", sourceIdx: 12, wantHit: fakeHash("cand-untitled")},
		{name: "titled name with an untitled file", sourceIdx: 14, wantHit: fakeHash("cand-untitled-file")},
		{name: "no match", sourceIdx: 16, wantHit: ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			source := torrents[tc.sourceIdx]
			sourceRelease := svcFull.releaseCache.Parse(source.Name)
			sourceFiles := filesByHash[source.Hash]
			sourceRead := namedRelease{release: sourceRelease, rawName: source.Name}
			if nameNeedsFiles(sourceRelease) {
				sourceRead, _ = svcFull.readSearchSource(t.Context(), &source, sourceFiles)
			}

			readsFull := svcFull.readLocalTorrents(t.Context(), instanceID, viewTorrents(views))
			refCandidates := referenceContentPrefilterCandidates(svcFull, instanceID, source.Hash, &source, sourceRead, sourceFiles, views, readsFull)
			gotCandidates := svcFull.collectContentPrefilterCandidates(instanceID, source.Hash, &source, sourceRead, sourceFiles, views, readsFull)
			var gotCandidateHashes []string
			for _, candidate := range gotCandidates {
				gotCandidateHashes = append(gotCandidateHashes, candidate.view.Hash)
			}
			slices.Sort(gotCandidateHashes)
			require.Equal(t, refCandidates, gotCandidateHashes)

			fullMatched, _, fullRejected, err := svcFull.findLayoutAwareContentPrefilterMatches(t.Context(), instanceID, source.Hash, &source, sourceRelease, views)
			require.NoError(t, err)
			heldMatched, _, heldRejected, err := svcHeld.findLayoutAwareContentPrefilterMatches(t.Context(), instanceID, source.Hash, &source, svcHeld.releaseCache.Parse(source.Name), views)
			require.NoError(t, err)

			require.Equal(t, sortedPrefilterMatchedHashes(fullMatched), sortedPrefilterMatchedHashes(heldMatched))
			require.Equal(t, fullRejected, heldRejected)
			if tc.wantHit != "" {
				require.Contains(t, sortedPrefilterMatchedHashes(heldMatched), tc.wantHit)
			} else {
				require.Empty(t, heldMatched)
			}
		})
	}
}

func TestPrefilterHeldViewsNarrowOnlyAnIndexThatMatchesTheViews(t *testing.T) {
	t.Parallel()

	primary := &models.Instance{ID: 1, Name: "primary", IsActive: true}
	empty := &models.Instance{ID: 2, Name: "empty", IsActive: true}
	titleMatch := qbt.Torrent{Hash: fakeHash("prefilter-views-title"), Name: "Harbor.Signal.S01E05.1080p.WEB-DL.H.264-LUMA", Size: 2_000_000, TotalSize: 2_000_000, Progress: 1}
	sizeMatch := qbt.Torrent{Hash: fakeHash("prefilter-views-size"), Name: "Quiet.Meadow.2020.1080p.BluRay.x264-LUMA", Size: 3_000_000, TotalSize: 3_000_000, Progress: 1}
	other := qbt.Torrent{Hash: fakeHash("prefilter-views-other"), Name: "Amber.Quay.S02E01.1080p.WEB-DL.H.264-LUMA", Size: 4_000_000, TotalSize: 4_000_000, Progress: 1}
	unindexed := qbt.Torrent{Hash: fakeHash("prefilter-views-new"), Name: "Copper.Fjord.S01E01.1080p.WEB-DL.H.264-LUMA", Size: 5_000_000, TotalSize: 5_000_000, Progress: 1}
	torrents := []qbt.Torrent{titleMatch, sizeMatch, other}

	syncMgr := newFakeSyncManager(primary, torrents, nil)
	syncMgr.cached[empty.ID] = nil
	syncMgr.all[empty.ID] = nil
	svc := testService(t, Parts{
		Instances: &fakeInstanceStore{instances: map[int]*models.Instance{primary.ID: primary, empty.ID: empty}},
		Sync:      syncMgr,
	})
	startHeldTitlesOnFake(t, svc)
	views := buildCrossInstanceViews(primary, torrents)
	keys := []string{"harbor signal"}

	viewHashes := func(views []internalqb.CrossInstanceTorrentView) []string {
		hashes := make([]string, len(views))
		for i, view := range views {
			hashes[i] = view.Hash
		}
		return hashes
	}

	t.Run("an index that matches the views narrows to title and size matches", func(t *testing.T) {
		narrowed, ok := svc.heldTitles.prefilterViews(primary.ID, views, keys, sizeMatch.Size, false)
		require.True(t, ok)
		require.Equal(t, []string{titleMatch.Hash, sizeMatch.Hash}, viewHashes(narrowed))
	})

	t.Run("an empty instance narrows to nothing", func(t *testing.T) {
		narrowed, ok := svc.heldTitles.prefilterViews(empty.ID, nil, keys, sizeMatch.Size, false)
		require.True(t, ok)
		require.Empty(t, narrowed)
	})

	t.Run("views with a torrent the index lacks are not narrowed", func(t *testing.T) {
		withNew := buildCrossInstanceViews(primary, append(slices.Clone(torrents), unindexed))
		_, ok := svc.heldTitles.prefilterViews(primary.ID, withNew, keys, sizeMatch.Size, false)
		require.False(t, ok)
	})

	t.Run("an instance that held titles has not seen is not narrowed", func(t *testing.T) {
		_, ok := svc.heldTitles.prefilterViews(99, views, keys, sizeMatch.Size, false)
		require.False(t, ok)
	})

	t.Run("an instance whose build failed is not narrowed", func(t *testing.T) {
		failed := testService(t, Parts{
			Instances: &fakeInstanceStore{instances: map[int]*models.Instance{primary.ID: primary}},
			Sync:      newFakeSyncManager(primary, torrents, nil),
		})
		startHeldTitlesOnFake(t, failed)
		failed.heldTitles.mu.Lock()
		failed.heldTitles.instances[primary.ID].index = nil
		failed.heldTitles.mu.Unlock()

		_, ok := failed.heldTitles.prefilterViews(primary.ID, views, keys, sizeMatch.Size, false)
		require.False(t, ok)
	})
}
