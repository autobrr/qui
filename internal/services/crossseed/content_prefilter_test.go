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

	emptyTitleName := "1080p.WEB-DL.H.264-LUMA"
	emptyTitleSize := int64(7_000_000)

	folderFiles := seasonFolderFiles()
	folderSize := sourceFilesTotalSize(folderFiles)
	folderTorrent := seasonFolderTorrent(fakeHash("prefilter-folder"))
	folderTorrent.Size = folderSize
	folderTorrent.TotalSize = folderSize
	folderTorrent.Tracker = "https://tracker-folder.test/announce"
	folderSourceName := localReadsPack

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
		qbt.Torrent{Hash: fakeHash("src-empty-title"), Name: emptyTitleName, Size: emptyTitleSize, TotalSize: emptyTitleSize, Progress: 1, Tracker: "https://t1.test/announce"},
		qbt.Torrent{Hash: fakeHash("cand-empty-title"), Name: emptyTitleName, Size: emptyTitleSize, TotalSize: emptyTitleSize, Progress: 1, Tracker: "https://t2.test/announce"},
		qbt.Torrent{Hash: fakeHash("src-folder-pack"), Name: folderSourceName, Size: folderSize, TotalSize: folderSize, Progress: 1, Tracker: "https://t1.test/announce"},
		folderTorrent,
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
		fakeHash("src-empty-title"):    {{Name: emptyTitleName + ".mkv", Size: emptyTitleSize}},
		fakeHash("cand-empty-title"):   {{Name: emptyTitleName + ".mkv", Size: emptyTitleSize}},
		fakeHash("src-folder-pack"):    folderFiles,
		folderTorrent.Hash:             folderFiles,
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
		{name: "empty title pointer equality", sourceIdx: 10, wantHit: fakeHash("cand-empty-title")},
		{name: "waiting season folder before memo", sourceIdx: 12, wantHit: folderTorrent.Hash},
		{name: "season folder after memo", sourceIdx: 12, wantHit: folderTorrent.Hash},
		{name: "no match", sourceIdx: 14, wantHit: ""},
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
