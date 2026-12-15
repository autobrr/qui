// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"slices"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/arr"
	"github.com/autobrr/qui/internal/services/jackett"
	"github.com/autobrr/qui/pkg/releases"
)

type corpusVerdict string

const (
	corpusMatch   corpusVerdict = "match"
	corpusNoMatch corpusVerdict = "no match"
	corpusSkip    corpusVerdict = "skip"
)

type matchPath string

const (
	pathSearch       matchPath = "search classifier"
	pathRetry        matchPath = "retry step"
	pathApply        matchPath = "apply"
	pathSeasonPack   matchPath = "season pack check"
	pathCrossSeedTab matchPath = "Cross-Seed tab"
	pathPrefilter    matchPath = "content prefilter"
	pathCrossMatch   matchPath = "cross-match sets"
	pathDedup        matchPath = "dedup"
	pathWebhook      matchPath = "webhook check"
)

type corpusDifference struct {
	verdict corpusVerdict
	reason  string
	issue   int
}

var corpusTickets = []int{}

func allowedDifference(verdict corpusVerdict, reason string) corpusDifference {
	return corpusDifference{verdict: verdict, reason: reason}
}

type corpusRow struct {
	name           string
	source         string
	candidate      string
	sourceSize     int64
	candidateSize  int64
	sourceFiles    qbt.TorrentFiles
	candidateFiles qbt.TorrentFiles
	titles         []string
	episodeMap     *models.EpisodeMap
	rescue         bool
	searchSource   string
	want           corpusVerdict
	differences    map[matchPath]corpusDifference
}

func TestMatchCorpus(t *testing.T) {
	unusedTickets := slices.Clone(corpusTickets)
	unreadPaths := make(map[matchPath]bool, len(corpusPaths))
	for _, p := range corpusPaths {
		unreadPaths[p.path] = true
	}
	for _, row := range corpusRows {
		t.Run(row.name, func(t *testing.T) {
			for path, difference := range row.differences {
				require.NotEqual(t, row.want, difference.verdict, "%s: a difference must differ from the row verdict", path)
				require.NotEmpty(t, difference.reason, "%s: a difference needs a reason", path)
				if difference.issue != 0 {
					require.Contains(t, corpusTickets, difference.issue, "%s: a known difference must name a ticket in corpusTickets", path)
					unusedTickets = slices.DeleteFunc(unusedTickets, func(issue int) bool { return issue == difference.issue })
				}
			}

			for _, p := range corpusPaths {
				difference, listed := row.differences[p.path]
				want := row.want
				if listed {
					want = difference.verdict
				}
				got := p.verdict(t, row)
				if got == corpusSkip {
					require.False(t, listed, "%s: the path skips this row, so it cannot list a difference", p.path)
					continue
				}
				delete(unreadPaths, p.path)
				assert.Equal(t, want, got, "%s", p.path)
			}
		})
	}
	assert.Empty(t, unusedTickets, "remove the tickets that no known difference names")
	assert.Empty(t, unreadPaths, "these paths skip every row")
}

const (
	corpusInstanceID       = 1
	corpusSourceHash       = "c0a5000000000000000000000000000000000001"
	corpusCandidateHash    = "c0a5000000000000000000000000000000000002"
	corpusSearchSourceHash = "c0a5000000000000000000000000000000000003"
)

var corpusInstance = &models.Instance{ID: corpusInstanceID, Name: "main"}

func corpusFiles(name string, size int64, files qbt.TorrentFiles) qbt.TorrentFiles {
	if files != nil {
		return files
	}
	if !strings.HasSuffix(name, ".mkv") {
		name += ".mkv"
	}
	return qbt.TorrentFiles{{Name: name, Size: size}}
}

func corpusTorrent(hash, dir, name string, size int64) qbt.Torrent {
	return qbt.Torrent{
		Hash:        hash,
		Name:        name,
		Size:        size,
		TotalSize:   size,
		Progress:    1,
		State:       qbt.TorrentStateUploading,
		SavePath:    "/downloads/" + dir,
		ContentPath: "/downloads/" + dir + "/" + name,
	}
}

func (row corpusRow) sourceTorrent() qbt.Torrent {
	return corpusTorrent(corpusSourceHash, "source", row.source, row.sourceSize)
}

func (row corpusRow) candidateTorrent() qbt.Torrent {
	return corpusTorrent(corpusCandidateHash, "candidate", row.candidate, row.candidateSize)
}

func (row corpusRow) corpusService(tb testing.TB, withCandidate bool) *Service {
	torrents := []qbt.Torrent{row.sourceTorrent()}
	files := map[string]qbt.TorrentFiles{
		corpusSourceHash: corpusFiles(row.source, row.sourceSize, row.sourceFiles),
	}
	if withCandidate {
		torrents = append(torrents, row.candidateTorrent())
		files[corpusCandidateHash] = corpusFiles(row.candidate, row.candidateSize, row.candidateFiles)
	}
	return manualMatchTestService(tb, corpusInstance, torrents, files)
}

func corpusVerdictOf(matched bool) corpusVerdict {
	if matched {
		return corpusMatch
	}
	return corpusNoMatch
}

func (row corpusRow) searchInput(t *testing.T, svc *Service) searchCandidateInput {
	t.Helper()
	source := row.sourceTorrent()
	sourceRead, _ := svc.readSearchSource(t.Context(), &source, corpusFiles(row.source, row.sourceSize, row.sourceFiles))
	return searchCandidateInput{
		Source:                sourceRead,
		Candidate:             namedRelease{release: svc.releaseCache.Parse(row.candidate), rawName: row.candidate},
		SourceTitles:          row.titles,
		EpisodeMap:            row.episodeMap,
		SourceSize:            row.sourceSize,
		CandidateSize:         row.candidateSize,
		TolerancePercent:      defaultSizeMismatchTolerancePercent,
		RescueTitleMismatches: row.rescue,
	}
}

func searchCorpusVerdict(t *testing.T, row corpusRow) corpusVerdict {
	t.Helper()
	svc := row.corpusService(t, false)
	return corpusVerdictOf(svc.matcher().classifySearchCandidate(row.searchInput(t, svc)).Accepted)
}

func retryCorpusVerdict(t *testing.T, row corpusRow) corpusVerdict {
	t.Helper()
	svc := row.corpusService(t, false)
	usable := svc.searchUsablePredicate(row.searchInput(t, svc))
	return corpusVerdictOf(usable(jackett.SearchResult{Title: row.candidate, Size: row.candidateSize}))
}

func applyCorpusVerdict(t *testing.T, row corpusRow) corpusVerdict {
	t.Helper()
	svc := row.corpusService(t, false)
	input := row.searchInput(t, svc)
	boundHash := corpusSourceHash
	if row.searchSource != "" {
		compared := corpusTorrent(corpusSearchSourceHash, "compared", row.searchSource, row.candidateSize)
		comparedFiles := corpusFiles(row.searchSource, row.candidateSize, row.candidateFiles)
		svc = manualMatchTestService(t, corpusInstance, []qbt.Torrent{row.sourceTorrent(), compared}, map[string]qbt.TorrentFiles{
			corpusSourceHash:       corpusFiles(row.source, row.sourceSize, row.sourceFiles),
			corpusSearchSourceHash: comparedFiles,
		})
		input.Source, _ = svc.readSearchSource(t.Context(), &compared, comparedFiles)
		input.SourceSize = row.candidateSize
		boundHash = corpusSearchSourceHash
	}
	req := &FindCandidatesRequest{TorrentName: row.candidate, TargetInstanceIDs: []int{corpusInstanceID}}
	decision := svc.matcher().classifySearchCandidate(input)
	require.True(t, decision.Accepted || row.searchSource == "", "search must admit the search source: %s", decision.RejectReason)
	if decision.Accepted {
		req.SearchDecision = decision.provenance().bindSource(corpusInstanceID, mustParseHash(t, boundHash))
	}
	req.TargetRelease = svc.readApplyTarget(row.candidate,
		corpusFiles(row.candidate, row.candidateSize, row.candidateFiles), req.SearchDecision.admitted())
	resp, err := svc.candidates.find(t.Context(), req, nil)
	require.NoError(t, err)
	if resp.seasonPackUsableEpisodes > 0 {
		return corpusMatch
	}
	for _, candidate := range resp.Candidates {
		if slices.ContainsFunc(candidate.Torrents, func(torrent *qbt.Torrent) bool { return torrent.Hash == corpusSourceHash }) {
			return corpusMatch
		}
	}
	return corpusNoMatch
}

func seasonPackCorpusVerdict(t *testing.T, row corpusRow) corpusVerdict {
	t.Helper()
	svc := row.corpusService(t, false)
	pack := svc.matcher().parseSeasonPackName(row.candidate)
	if !isTVEpisode(svc.releaseCache.Parse(row.source)) || isTVEpisode(pack) {
		return corpusSkip
	}
	if !isTVSeasonPack(pack) {
		return corpusNoMatch
	}
	var packEpisodes map[episodeIdentity]packEpisodeOrigin
	if row.candidateFiles != nil {
		packEpisodes = svc.matcher().extractPackEpisodes(row.candidateFiles, pack)
		require.NotEmpty(t, packEpisodes, "the candidate files hold no episode")
	}
	settings := models.DefaultCrossSeedAutomationSettings()
	settings.SeasonPackEnabled = true
	views := buildCrossInstanceViews(corpusInstance, []qbt.Torrent{row.sourceTorrent()})
	if row.candidateFiles != nil {
		matched := svc.matchEpisodeCandidatesDetailed(corpusInstanceID, views, row.candidate, pack, packEpisodes, settings, row.titles)
		if len(matched) == 0 {
			return corpusNoMatch
		}
		selected, _, err := svc.resolveSeasonPackLocalFilesForCandidates(t.Context(), fsops.HostPaths, corpusInstanceID,
			matched, row.candidateFiles, pack, row.candidate, settings, row.titles, nil)
		require.NoError(t, err)
		return corpusVerdictOf(len(selected) > 0)
	}
	return corpusVerdictOf(len(svc.matchEpisodeCandidatesDetailed(corpusInstanceID, views, row.candidate, pack, packEpisodes, settings, row.titles)) > 0)
}

func crossSeedTabCorpusVerdict(t *testing.T, row corpusRow) corpusVerdict {
	t.Helper()
	svc := row.corpusService(t, true)
	resp, err := svc.FindCrossSeeds(t.Context(), corpusInstanceID, mustParseHash(t, corpusSourceHash))
	require.NoError(t, err)
	return corpusVerdictOf(slices.ContainsFunc(resp.Matches, func(match LocalMatch) bool { return match.Hash == corpusCandidateHash }))
}

func prefilterCorpusVerdict(t *testing.T, row corpusRow) corpusVerdict {
	t.Helper()
	svc := row.corpusService(t, true)
	source := row.sourceTorrent()
	views := buildCrossInstanceViews(corpusInstance, []qbt.Torrent{source, row.candidateTorrent()})
	matched, _, _, err := svc.findLayoutAwareContentPrefilterMatches(t.Context(), corpusInstanceID, corpusSourceHash,
		&source, svc.releaseCache.Parse(row.source), views)
	require.NoError(t, err)
	return corpusVerdictOf(slices.ContainsFunc(matched, func(match contentPrefilterMatchedTorrent) bool {
		return match.view.Hash == corpusCandidateHash
	}))
}

func crossMatchCorpusVerdict(t *testing.T, row corpusRow) corpusVerdict {
	t.Helper()
	svc := row.corpusService(t, true)
	result := svc.BuildCrossMatchSets(t.Context(), corpusInstanceID, CrossMatchNeeds{SameExists: true})
	_, matched := result.SameInstanceExists[corpusSourceHash]
	return corpusVerdictOf(matched)
}

func dedupCorpusVerdict(t *testing.T, row corpusRow) corpusVerdict {
	t.Helper()
	svc := row.corpusService(t, true)
	deduped, _ := svc.deduplicateSourceTorrents(t.Context(), corpusInstanceID, []*qbt.Torrent{new(row.sourceTorrent()), new(row.candidateTorrent())})
	return corpusVerdictOf(len(deduped) == 1)
}

type corpusAlternateTitles []string

func (c corpusAlternateTitles) AlternateTitles(context.Context, HeldRelease) (AlternateTitles, error) {
	return AlternateTitles{Titles: c}, nil
}

func webhookCorpusVerdict(t *testing.T, row corpusRow) corpusVerdict {
	t.Helper()
	source := row.sourceTorrent()
	rig := newHeldRig(t, serveHeldLibrary(t, []qbt.Torrent{source}, map[string]qbt.TorrentFiles{
		corpusSourceHash: corpusFiles(row.source, row.sourceSize, row.sourceFiles),
	}))
	rig.settings = *models.DefaultCrossSeedAutomationSettings()
	rig.settings.RescueTitleMismatches = row.rescue
	rig.startNoBackgroundSyncs()
	var sources []AlternateTitleSource
	if len(row.titles) > 0 {
		sources = append(sources, corpusAlternateTitles(row.titles))
	}
	svc, sonarr := rig.heldTitles(t.Context(), sources...)
	rig.waitReady(svc)
	for _, contentType := range releases.ContentTypes {
		requireCaughtUpOn(t, svc, string(contentType))
	}
	sonarr.result = &arr.ExternalIDsResult{EpisodeMap: row.episodeMap}
	resp := checkAnnounce(t, svc, row.candidate, uint64(row.candidateSize))
	return corpusVerdictOf(slices.ContainsFunc(resp.Matches, func(match WebhookCheckMatch) bool { return match.TorrentHash == corpusSourceHash }))
}
