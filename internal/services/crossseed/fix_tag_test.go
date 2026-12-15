// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"slices"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/stringutils"
)

func TestAnExactSizeMatchAcrossAFixTagNeedsVerification(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	tests := []struct {
		name      string
		source    string
		candidate string
		fixTag    bool
	}{
		{name: "repack", source: "Cedar.Harbor.S01E02.1080p.WEB.h264-NOVA", candidate: "Cedar.Harbor.S01E02.REPACK.1080p.WEB.h264-NOVA", fixTag: true},
		{name: "rerepack", source: "Cedar.Harbor.S01E02.REPACK.1080p.WEB.h264-NOVA", candidate: "Cedar.Harbor.S01E02.REREPACK.1080p.WEB.h264-NOVA", fixTag: true},
		{name: "numbered repack", source: "Cedar.Harbor.S01E02.REPACK.1080p.WEB.h264-NOVA", candidate: "Cedar.Harbor.S01E02.REPACK2.1080p.WEB.h264-NOVA", fixTag: true},
		{name: "proper", source: "Cedar.Harbor.S01E02.1080p.WEB.h264-NOVA", candidate: "Cedar.Harbor.S01E02.PROPER.1080p.WEB.h264-NOVA", fixTag: true},
		{name: "rerip", source: "Quiet.Orchard.2019.1080p.BluRay.x264-NOVA", candidate: "Quiet.Orchard.2019.RERIP.1080p.BluRay.x264-NOVA", fixTag: true},
		{name: "version on one side", source: "[Lumen] Paper Lantern - 05 [1080p].mkv", candidate: "[Lumen] Paper Lantern - 05v2 [1080p].mkv", fixTag: true},
		{name: "two versions", source: "[Lumen] Paper Lantern - 05v2 [1080p].mkv", candidate: "[Lumen] Paper Lantern - 05v3 [1080p].mkv", fixTag: true},
		{name: "first version", source: "[Lumen] Paper Lantern - 05 [1080p].mkv", candidate: "[Lumen] Paper Lantern - 05v1 [1080p].mkv"},
		{name: "same fix tag", source: "Cedar.Harbor.S01E02.REPACK.1080p.WEB.h264-NOVA", candidate: "Cedar.Harbor.S01E02.REPACK.1080p.WEB.h264-NOVA"},
		{name: "web source relabel", source: "Cedar.Harbor.S01E02.1080p.WEB-DL.h264-NOVA", candidate: "Cedar.Harbor.S01E02.1080p.WEBRip.h264-NOVA"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			for _, ignoreRepack := range []bool{false, true} {
				policy := matchPolicy{SizeTolerancePercent: 5, SeasonPack: seasonPackMatchOptions{skipRepackCompare: ignoreRepack}}
				verdict := m.matchVerdict(m.readName(tt.source), m.readName(tt.candidate), matchEvidence{SourceSize: 1 << 30, CandidateSize: 1 << 30}, policy)
				require.True(t, verdict.Matched, "ignore REPACK differences: %t: %s", ignoreRepack, verdict.RejectReason)
			}
			require.Equal(t, tt.fixTag, m.pairCrossesFixTag(m.readName(tt.source), m.readName(tt.candidate)))

			decision := m.classifySearchCandidate(searchCandidateInput{
				Source: m.readName(tt.source), Candidate: m.readName(tt.candidate),
				SourceSize: 1 << 30, CandidateSize: 1 << 30, TolerancePercent: 5,
			})
			require.True(t, decision.Accepted, decision.RejectReason)
			require.Equal(t, tt.fixTag, decision.provenance().FixTag)
			require.Equal(t, tt.fixTag, searchDecisionRequiresVerification(decision.provenance()))
		})
	}
}

func TestAFixTagOnlyInTheTorrentNameNeedsVerification(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	const file = "Cedar.Harbor.S01E06.1080p.WEB.h264-NOVA"
	tests := []struct {
		name    string
		rawName string
		fixTag  bool
	}{
		{name: "a repack folder around an untagged file", rawName: "Cedar.Harbor.S01E06.REPACK.1080p.WEB.h264-NOVA", fixTag: true},
		{name: "an untagged folder around an untagged file", rawName: file},
		{name: "no torrent name", rawName: ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			folder := namedRelease{release: m.parseFileRelease(file + ".mkv"), rawName: tt.rawName}
			evidence := matchEvidence{SourceSize: 1 << 30, CandidateSize: 1 << 30}
			for _, sides := range [][2]namedRelease{{folder, m.readName(file)}, {m.readName(file), folder}} {
				verdict := m.matchVerdict(sides[0], sides[1], evidence, matchPolicy{SizeTolerancePercent: 5})
				require.True(t, verdict.Matched, verdict.RejectReason)
				require.Equal(t, tt.fixTag, m.pairCrossesFixTag(sides[0], sides[1]), "folder is the source: %t", sides[0] == folder)
			}
		})
	}
}

func TestApplyAsksForAFixTagRecheck(t *testing.T) {
	t.Parallel()

	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	const episode = "Cedar.Harbor.S01E05.1080p.WEB.h264-NOVA"
	repackEpisode := &qbt.Torrent{Hash: adderV1, Name: "Cedar.Harbor.S01E05.REPACK.1080p.WEB.h264-NOVA"}
	pack := &qbt.Torrent{Hash: adderV1, Name: "Cedar.Harbor.S01.1080p.WEB.h264-NOVA"}
	movie := &qbt.Torrent{Hash: adderV1, Name: "Quiet.Orchard.2019.1080p.BluRay.x264-NOVA"}
	packFiles := qbt.TorrentFiles{
		{Name: pack.Name + "/Cedar.Harbor.S01E04.1080p.WEB.h264-NOVA.mkv", Size: 900},
		{Name: pack.Name + "/Cedar.Harbor.S01E05.REPACK.1080p.WEB.h264-NOVA.mkv", Size: 1000},
	}
	searched := func(fixTag bool) *CrossSeedRequest {
		return &CrossSeedRequest{SearchDecision: searchDecisionProvenance{
			Class: searchCandidateClassStrict, SourceInstanceID: 1, SourceHash: mustParseHash(t, adderV1), FixTag: fixTag,
		}}
	}

	tests := []struct {
		name          string
		local         *qbt.Torrent
		localFiles    qbt.TorrentFiles
		incoming      string
		incomingName  string
		incomingFiles qbt.TorrentFiles
		req           *CrossSeedRequest
		want          VerifyReason
	}{
		{
			name: "a repack torrent name around an untagged file", local: &qbt.Torrent{Hash: adderV1, Name: episode},
			incoming: episode, incomingName: "Cedar.Harbor.S01E05.REPACK.1080p.WEB.h264-NOVA", req: searched(false), want: VerifyFixTag,
		},
		{name: "names differ without a search", local: repackEpisode, incoming: episode, want: VerifyFixTag},
		{name: "same names without a search", local: repackEpisode, incoming: repackEpisode.Name, want: VerifyNone},
		{name: "search verdict crossed a fix tag", local: repackEpisode, incoming: episode, req: searched(true), want: VerifyFixTag},
		{name: "names differ after a search verdict that crossed none", local: repackEpisode, incoming: episode, req: searched(false), want: VerifyFixTag},
		{name: "manual match keeps its own reason", local: repackEpisode, incoming: episode, req: &CrossSeedRequest{ManualTargetHash: adderV1}, want: VerifyManual},
		{
			name: "a repack file inside an untagged pack", local: pack, localFiles: packFiles,
			incoming: episode, incomingFiles: qbt.TorrentFiles{{Name: episode + ".mkv", Size: 1000}}, req: searched(false), want: VerifyFixTag,
		},
		{
			name: "a repack file among equal sizes", local: pack, localFiles: qbt.TorrentFiles{
				{Name: pack.Name + "/Cedar.Harbor.S01E04.1080p.WEB.h264-NOVA.mkv", Size: 1000},
				{Name: pack.Name + "/Cedar.Harbor.S01E05.REPACK.1080p.WEB.h264-NOVA.mkv", Size: 1000},
			},
			incoming: pack.Name, incomingFiles: qbt.TorrentFiles{
				{Name: pack.Name + "/Cedar.Harbor.S01E04.1080p.WEB.h264-NOVA.mkv", Size: 1000},
				{Name: pack.Name + "/Cedar.Harbor.S01E05.1080p.WEB.h264-NOVA.mkv", Size: 1000},
			}, want: VerifyFixTag,
		},
		{
			name: "a renamed repack among equal sizes keeps its pair", local: pack, localFiles: qbt.TorrentFiles{
				{Name: pack.Name + "/Cedar.Harbor.S01E04.1080p.WEB.h264-NOVA.mkv", Size: 1000},
				{Name: pack.Name + "/Cedar.Harbor.S01E05.REPACK.1080p.WEB.h264-NOVA.mkv", Size: 1000},
			},
			incoming: pack.Name, incomingFiles: qbt.TorrentFiles{
				{Name: pack.Name + "/cedar.harbor.s01e04.1080p.web.h264-nova.mkv", Size: 1000},
				{Name: pack.Name + "/Cedar Harbor S01E05 REPACK 1080p WEB h264-NOVA.mkv", Size: 1000},
			}, want: VerifyNone,
		},
		{
			name: "renamed files among equal sizes pair by episode", local: pack, localFiles: qbt.TorrentFiles{
				{Name: pack.Name + "/Cedar.Harbor.S01E04.1080p.WEB.h264-NOVA.mkv", Size: 1000},
				{Name: pack.Name + "/Cedar.Harbor.S01E05.REPACK.1080p.WEB.h264-NOVA.mkv", Size: 1000},
			},
			incoming: pack.Name, incomingFiles: qbt.TorrentFiles{
				{Name: pack.Name + "/Cedar Harbor S01E04 1080p WEB h264-NOVA.mkv", Size: 1000},
				{Name: pack.Name + "/Cedar Harbor S01E05 1080p WEB h264-NOVA.mkv", Size: 1000},
			}, want: VerifyFixTag,
		},
		{
			name: "a file pairs by name before a same-size proper", local: movie, localFiles: qbt.TorrentFiles{
				{Name: movie.Name + "/" + movie.Name + ".mkv", Size: 1000},
				{Name: movie.Name + "/Quiet.Orchard.2019.PROPER.1080p.BluRay.x264-NOVA.mkv", Size: 1000},
			},
			incoming: movie.Name, incomingFiles: qbt.TorrentFiles{{Name: movie.Name + "/" + movie.Name + ".mkv", Size: 1000}}, want: VerifyNone,
		},
		{
			name: "a renamed file with no episode meets every same-size file", local: movie, localFiles: qbt.TorrentFiles{
				{Name: movie.Name + "/" + movie.Name + ".mkv", Size: 1000},
				{Name: movie.Name + "/Quiet.Orchard.2019.PROPER.1080p.BluRay.x264-NOVA.mkv", Size: 1000},
			},
			incoming: movie.Name, incomingFiles: qbt.TorrentFiles{{Name: movie.Name + "/Quiet Orchard 2019 1080p BluRay x264-NOVA.mkv", Size: 1000}}, want: VerifyFixTag,
		},
		{
			name: "a renamed episode skips a same-size repack of another episode", local: pack, localFiles: qbt.TorrentFiles{
				{Name: pack.Name + "/Cedar.Harbor.S01E06.REPACK.1080p.WEB.h264-NOVA.mkv", Size: 1000},
				{Name: pack.Name + "/Cedar.Harbor.S01E05.1080p.WEB.h264-NOVA.mkv", Size: 1000},
			},
			incoming: pack.Name, incomingFiles: qbt.TorrentFiles{{Name: pack.Name + "/Cedar Harbor S01E05 1080p WEB h264-NOVA.mkv", Size: 1000}}, want: VerifyNone,
		},
		{
			name: "an empty file has no bytes to check", local: pack, localFiles: qbt.TorrentFiles{
				{Name: pack.Name + "/Cedar.Harbor.S01E04.1080p.WEB.h264-NOVA.mkv", Size: 900},
				{Name: pack.Name + "/Cedar.Harbor.S01E05.REPACK.1080p.WEB.h264-NOVA.txt", Size: 0},
			},
			incoming: pack.Name, incomingFiles: qbt.TorrentFiles{
				{Name: pack.Name + "/Cedar.Harbor.S01E04.1080p.WEB.h264-NOVA.mkv", Size: 900},
				{Name: pack.Name + "/Cedar.Harbor.S01E05.1080p.WEB.h264-NOVA.txt", Size: 0},
			}, want: VerifyNone,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			candidate := CrossSeedCandidate{InstanceID: 1, Torrents: []*qbt.Torrent{tt.local}}
			sides := fixTagSides{local: tt.local, localFiles: tt.localFiles, incoming: m.readName(tt.incoming).release, incomingName: tt.incomingName, incomingFiles: tt.incomingFiles}
			require.Equal(t, tt.want, verifyReason(candidate, tt.local.Hash, tt.req, m.crossesFixTag(candidate, tt.req, sides)))
		})
	}
}

func TestProcessCrossSeedCandidate_FixTagAddsStoppedAndChecks(t *testing.T) {
	t.Parallel()

	const (
		local    = "Cedar.Harbor.S01E05.REPACK.1080p.WEB.h264-NOVA"
		incoming = "Cedar.Harbor.S01E05.1080p.WEB.h264-NOVA"
		newHash  = "feedfacefeedfacefeedfacefeedfacefeedface"
	)
	tests := []struct {
		name        string
		incoming    string
		skipRecheck bool
		wantStatus  runresult.Reason
		wantChecked bool
	}{
		{name: "a fix tag is added stopped and checked", incoming: incoming, wantStatus: runresult.Added, wantChecked: true},
		{name: "skip recheck skips a fix tag", incoming: incoming, skipRecheck: true, wantStatus: runresult.SkippedRecheckFixTag},
		{name: "the same fix tag starts without a check", incoming: local, skipRecheck: true, wantStatus: runresult.Added},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			sourceFiles := qbt.TorrentFiles{{Name: tt.incoming + ".mkv", Size: 1 << 30}}
			candidateFiles := qbt.TorrentFiles{{Name: local + ".mkv", Size: 1 << 30}}
			service, sync, candidate := newRenameOnlyService(t, &models.Instance{ID: 1}, "matchedhash", local, candidateFiles, newHash, sourceFiles)
			startPaused := false
			req := &CrossSeedRequest{SkipRecheck: tt.skipRecheck, StartPaused: &startPaused}

			result := realInjection(service).singleAdd.process(t.Context(), candidate, []byte("torrent"), mustParseHash(t, newHash), infohash.Hash{}, tt.incoming, req, service.releaseCache.Parse(tt.incoming), sourceFiles, nil, nil)

			require.Equal(t, tt.wantStatus, result.Status, "message: %s", result.Message)
			if tt.wantStatus != runresult.Added {
				require.Nil(t, sync.addTorrentOpts)
				return
			}
			_, skipChecking := sync.addTorrentOpts["skip_checking"]
			require.Equal(t, !tt.wantChecked, skipChecking)
			require.Equal(t, tt.wantChecked, sync.addTorrentOpts["stopped"] == "true")
			require.Equal(t, tt.wantChecked, strings.Contains(result.Message, fixTagRecheckMessage))
			require.Equal(t, tt.wantChecked, slices.Contains(sync.bulkActions, "recheck:"+newHash))
		})
	}
}
