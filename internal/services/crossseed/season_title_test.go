// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"encoding/base64"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/rls"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/infohash"
)

const seasonTitleName = "Copper.Season.2.2008.1080p.AMZN.WEB-DL.DDP5.1.H.264-MOCK"

func TestReadSeasonInMovieTitle(t *testing.T) {
	const name = seasonTitleName
	torrent := &qbt.Torrent{Hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", Name: name, Progress: 1}
	files := qbt.TorrentFiles{{Name: name + ".mkv", Size: 1024}, {Name: "sample.mkv", Size: 10}}
	instance := &models.Instance{ID: 1, Name: "main"}
	svc := manualMatchTestService(t, instance, []qbt.Torrent{*torrent}, map[string]qbt.TorrentFiles{torrent.Hash: files})
	analysis, err := svc.AnalyzeTorrentForSearchAsync(t.Context(), instance.ID, mustParseHash(t, torrent.Hash), false)
	require.NoError(t, err)
	require.Equal(t, []string{"movie-search"}, analysis.TorrentInfo.RequiredCaps)
	source, content := svc.readSearchSource(t.Context(), torrent, files)
	require.Equal(t, "movie", content.ContentType)
	query := svc.matcher().buildTorznabRequest(torznabRequestInput{torrentName: name, source: source, contentInfo: content}).Req
	require.Equal(t, "Copper Season 2", query.Query)
	require.Equal(t, 2008, query.Year)
	require.Nil(t, query.Season)
	special := svc.matcher().fileReleaseForTorrent("Copper.S00E01/"+name+".mkv", source.release)
	require.Equal(t, rls.Episode, special.Type)
	require.Equal(t, 1, special.Episode)
	reads := svc.readLocalTorrents(t.Context(), 1, slices.Values([]*qbt.Torrent{torrent}))
	for _, read := range []namedRelease{source, svc.readApplyTarget(name, files, false), reads.read(svc.matcher(), 1, torrent)} {
		require.Equal(t, "Copper Season 2", read.release.Title)
		require.Equal(t, rls.Movie, read.release.Type)
		require.Zero(t, read.release.Series)
		require.Equal(t, 2008, read.release.Year)
		require.Equal(t, "MOCK", read.release.Group)
	}
	tv := svc.readApplyTarget(name, qbt.TorrentFiles{{Name: "Copper.S02E01.mkv"}, {Name: "Copper.S02E02.mkv"}}, false)
	require.True(t, isTVSeasonPack(tv.release))
	require.Equal(t, "Copper", tv.release.Title)
}

func TestSeasonTitleDirectMatchesKeepTheMovieAndPackSeparate(t *testing.T) {
	const size = 1 << 20
	const name = seasonTitleName
	held := qbt.Torrent{Hash: readsNamedHash, Name: name, Size: size, TotalSize: size, Progress: 1}
	files := qbt.TorrentFiles{{Name: name + ".mkv", Size: size}}
	svc, recorder := localReadsService(t, Parts{}, []qbt.Torrent{held}, map[string]qbt.TorrentFiles{held.Hash: files})
	for _, tc := range []struct {
		title string
		match bool
	}{
		{name, true},
		{"Copper Season 2 (2008) 1080p AMZN WEB-DL DDP5.1 H.264-MOCK", true},
		{"Copper.S02.2008.1080p.AMZN.WEB-DL.DDP5.1.H.264-MOCK", false},
		{"Copper.Season.3.2010.1080p.AMZN.WEB-DL.DDP5.1.H.264-MOCK", false},
	} {
		t.Run(tc.title, func(t *testing.T) {
			response, err := svc.CheckWebhook(t.Context(), &WebhookCheckRequest{InstanceIDs: []int{1}, TorrentName: tc.title, Size: size + 1})
			require.NoError(t, err)
			require.Equal(t, tc.match, response.CanCrossSeed)
		})
	}
	require.Equal(t, []string{held.Hash}, recorder.requests())
	m := svc.matcher()
	movie := svc.readApplyTarget(name, files, false)
	pack := svc.readApplyTarget(name, qbt.TorrentFiles{{Name: "Copper.S02E01.mkv"}, {Name: "Copper.S02E02.mkv"}}, false)
	for _, source := range []namedRelease{movie, pack} {
		decision := m.classifySearchCandidate(searchCandidateInput{Source: source, Candidate: m.readName(name), SourceSize: size, CandidateSize: size})
		require.True(t, decision.Accepted, decision.RejectReason)
		require.True(t, m.downloadReadsAsListing(decision.provenance(), source, source, false))
		other := pack
		if source == pack {
			other = movie
		}
		require.False(t, m.downloadReadsAsListing(decision.provenance(), source, other, false))
	}
	require.False(t, m.matchVerdict(movie, pack, matchEvidence{SourceSize: size, CandidateSize: size}, matchPolicy{}).Matched)
}

func TestSeasonTitleManualAndAutomaticMatch(t *testing.T) {
	const name = seasonTitleName
	const size = 1 << 20
	held := qbt.Torrent{Hash: readsNamedHash, Name: name, Size: size, TotalSize: size, Progress: 1, SavePath: "/downloads"}
	files := qbt.TorrentFiles{{Name: name + "/" + name + ".mkv", Size: size}}
	data := createNamedFileTestTorrent(t, name, name+".mkv", size)
	t.Run("manual", func(t *testing.T) {
		nfo := qbt.TorrentFile{Name: "info.nfo", Size: 100}
		withNFO := held
		withNFO.Size += nfo.Size
		withNFO.TotalSize = withNFO.Size
		byHash := map[string]qbt.TorrentFiles{held.Hash: append(files, nfo)}
		candidates := append(manualShortlistDecoys(byHash, size), withNFO)
		recorder := &fileRequestRecorder{fakeSyncManager: newFakeSyncManager(localReadsInstance, candidates, byHash)}
		svc := manualMatchServiceOn(t, localReadsInstance, Parts{Sync: recorder})
		proposals, err := svc.ManualMatchProposals(t.Context(), 1, data, infohash.Hash{})
		require.NoError(t, err)
		require.False(t, proposals.PackMode)
		require.Len(t, proposals.Proposals, 1)
		require.Equal(t, held.Hash, proposals.Proposals[0].Hash)
		require.Len(t, recorder.requests(), manualMatchCoarseLimit)
	})
	t.Run("automatic", func(t *testing.T) {
		svc := manualMatchTestService(t, localReadsInstance, []qbt.Torrent{held}, map[string]qbt.TorrentFiles{held.Hash: files})
		response, err := svc.CrossSeed(t.Context(), &CrossSeedRequest{TorrentData: base64.StdEncoding.EncodeToString(data), TargetInstanceIDs: []int{1}})
		require.NoError(t, err)
		require.True(t, response.Success, "same movie should match, got %+v", response.Results)
	})
}

func TestSeasonTitlePackCheckRequiresEpisodes(t *testing.T) {
	const name = seasonTitleName
	instance := &models.Instance{ID: 1, Name: "main", IsActive: true, HasLocalFilesystemAccess: true, UseHardlinks: true, HardlinkBaseDir: t.TempDir()}
	svc := testService(t, Parts{Instances: &fakeInstanceStore{instances: map[int]*models.Instance{1: instance}}, Sync: newFakeSyncManager(instance, nil, nil), Settings: defaultSettings(true, 0.75)})
	for _, tc := range []struct {
		name   string
		files  []string
		reason string
	}{
		{"listing", nil, "not_season_pack"},
		{"movie", []string{name + ".mkv"}, "not_season_pack"},
		{"mixed", []string{"Copper.S02E01.mkv", name + ".mkv"}, "not_season_pack"},
		{"pack", []string{"Copper.S02E01.mkv", "Copper.S02E02.mkv"}, seasonPackNoMatchesReason},
		{"season from pack", []string{"Copper.E01.mkv", "Copper.E02.mkv"}, seasonPackNoMatchesReason},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data := ""
			if tc.files != nil {
				data = base64.StdEncoding.EncodeToString(createTestTorrent(t, name, tc.files, 262144))
			}
			resp, err := svc.checkSeasonPack(t.Context(), seasonPackRequest{name: name, torrentData: data, instanceIDs: []int{1}})
			require.NoError(t, err)
			require.Equal(t, tc.reason, resp.reason)
		})
	}
}
