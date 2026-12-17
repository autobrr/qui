// Copyright (c) 2025, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"strings"
	"testing"
	"time"

	"github.com/autobrr/go-cache/ttlcache"
	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/expr-lang/expr/vm"
	"github.com/lithammer/fuzzysearch/fuzzy"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/pkg/stringutils"
)

var searchFastPathSamples = []string{
	"",
	"a",
	"Some.Release.Title.S01E02.2160p.WEB-DL-GRPA",
	"some release title s01e02",
	"UPPER.CASE.ONLY",
	"mixed_Case-With[Brackets](And){Braces}",
	"  leading and trailing  ",
	"multiple    inner   spaces",
	"Bjørnen.Sover.2019.1080p",
	"Æbler.Og.Pærer",
	"Ünïcödé Ñämé",
	"Amélie",
	"Amelie",
	"é",
	"ex",
	"tab\tand\nnewline",
	"...leading.separators",
	"trailing.separators...",
	"cross-seed, unregistered, permaseed",
	"ZEBRA.Zone.AZ",
}

func TestNormalizeForSearchMatchesReference(t *testing.T) {
	for _, sample := range searchFastPathSamples {
		assert.Equal(t, normalizeForSearchUnicode(sample), normalizeForSearch(sample), "input %q", sample)
	}
}

func TestRankFuzzyMatchesLibrary(t *testing.T) {
	for _, rawSource := range searchFastPathSamples {
		source := normalizeForSearch(rawSource)
		folded := isASCIIFolded(source)

		for _, rawTarget := range searchFastPathSamples {
			target := normalizeForSearch(rawTarget)
			rank := rankFuzzy(source, target, folded)

			assert.Equal(t, fuzzy.MatchNormalizedFold(source, target), rank >= 0,
				"membership for source %q target %q", source, target)

			if libRank := fuzzy.RankMatchNormalizedFold(source, target); libRank >= 0 {
				assert.Equal(t, libRank, rank, "source %q target %q", source, target)
			}
		}
	}
}

func TestFuzzyMissNormalizesOnce(t *testing.T) {
	const query, name = "zzz", "île du nord"
	var rank int
	single := testing.AllocsPerRun(50, func() {
		rank = fuzzy.RankMatchNormalizedFold(query, name)
	})
	require.Negative(t, rank)
	allocs := testing.AllocsPerRun(50, func() {
		rank = rankFuzzy(query, name, true)
	})
	require.Negative(t, rank)
	require.LessOrEqual(t, allocs, single+1)
}

func TestListRulesExprFilter(t *testing.T) {
	sm := &SyncManager{exprCache: ttlcache.New[string, *vm.Program](ttlcache.SetDefaultTTL(5 * time.Minute))}
	torrents := []qbt.Torrent{
		{Hash: "A", Name: "low", Ratio: 0.5},
		{Hash: "B", Name: "high", Ratio: 2.5},
	}

	filtered := listRows(sm, nil, torrents, FilterOptions{Expr: "Ratio > 1"}, nil, false, nil)

	require.Len(t, filtered, 1)
	assert.Equal(t, "B", filtered[0].Hash)
}

func referenceSearchMatches(t *qbt.Torrent, query string) bool {
	search := parseTorrentSearch(query)
	if len(search.excluded) > 0 && strings.EqualFold(t.Name, query) {
		return true
	}
	if search.include == nil && len(search.excluded) == 0 {
		return true
	}
	normName := normalizeForSearchUnicode(t.Name)
	normCat := normalizeForSearchUnicode(t.Category)
	normTags := normalizeForSearchUnicode(t.Tags)

	if inc := search.include; inc != nil {
		matched := false
		switch {
		case inc.glob && torrentMatchesGlob(t, inc.lower):
			matched = true
		case stringutils.ContainsFold(t.Name, inc.lower) ||
			stringutils.ContainsFold(t.Category, inc.lower) ||
			stringutils.ContainsFold(t.Tags, inc.lower):
			matched = true
		case inc.couldBeHash &&
			(stringutils.ContainsFold(t.Hash, inc.lower) ||
				stringutils.ContainsFold(t.InfohashV1, inc.lower) ||
				stringutils.ContainsFold(t.InfohashV2, inc.lower)):
			matched = true
		case strings.Contains(normName, inc.normalized) ||
			strings.Contains(normCat, inc.normalized) ||
			strings.Contains(normTags, inc.normalized):
			matched = true
		case len(inc.words) > 1:
			allWords := true
			for _, w := range inc.words {
				if !strings.Contains(normName, w) && !strings.Contains(normCat, w) && !strings.Contains(normTags, w) {
					allWords = false
					break
				}
			}
			matched = allWords
		}
		if !matched {
			score := rankFuzzy(inc.normalized, normName, inc.folded)
			matched = score >= 0 && score < maxFuzzyRank
		}
		if !matched {
			return false
		}
	}
	for _, ex := range search.excluded {
		if ex.glob && torrentMatchesGlob(t, ex.lower) {
			return false
		}
		if stringutils.ContainsFold(t.Name, ex.lower) ||
			stringutils.ContainsFold(t.Category, ex.lower) ||
			stringutils.ContainsFold(t.Tags, ex.lower) {
			return false
		}
		if ex.normalized != "" && ex.normalized != ex.lower &&
			(strings.Contains(normName, ex.normalized) ||
				strings.Contains(normCat, ex.normalized) ||
				strings.Contains(normTags, ex.normalized)) {
			return false
		}
	}
	return true
}

func TestSearchTorrentsASCIIFastPathMatchesReference(t *testing.T) {
	t.Parallel()

	torrents := []qbt.Torrent{
		{Name: "Some.Release.Title.S01E02.2160p.WEB-DL-GRPA", Category: "movies/4k", Tags: "cross-seed, permaseed", Hash: "0123456789abcdef0123456789abcdef01234567"},
		{Name: "!WEB-DL"},
		{Name: "...Leading---And___Trailing...", Category: "WEB-DL", Tags: "tag_one, tag-two"},
		{Name: "Abcdefghijkl", Category: "", Tags: ""},
		{Name: "Nopqrstuvwxyz", Category: "tv", Tags: "sonarr"},
		{Name: "Amélie", Category: "français", Tags: "été"},
		{Name: "Φως"},
		{Name: "Cafe\u0301\u0301\u0301\u0301\u0301\u0301\u0301\u0301\u0301\u0301\u0301\u0301", Category: "café", Tags: "niño"},
		{Name: "Some.Release.Amélie.2160p.WEB-DL.DDP5.1.HDR-GRPA", Category: "movies", Tags: "hd"},
		{Name: "web-web-dl", Category: "foo\u00a0bar", Tags: "a.b"},
		{Name: "a.b.c", Category: "x", Tags: "y"},
		{Name: "Amelie"},
		{Name: "ZEBRA.Zone"},
		{Name: "q...r"},
		{Name: "q..r.."},
		{Name: ".a123456789z"},
		{Name: "a.12345678.z"},
		{Name: "a1b.c1d"},
		{Name: "a\U00020000\U00020000\U00020000\U00020000\U00020000c"},
		{Name: "aééééééééééc"},
		{Name: "a1234567890c"},
	}

	queries := []string{
		"",
		"   ",
		"s01e02",
		".s01e02.",
		"web dl",
		"WEB-DL",
		"some 2160p release",
		"some -2160p",
		"!WEB-DL",
		"-tag-two",
		"+grpa -tv",
		"...",
		"acl",
		"nqz",
		"amelie",
		"amélie",
		"ΦΩΣ",
		"cafe",
		"zzzzz nothing here",
		"01234567",
		"mov*",
		"foo bar",
		"a b c",
		"a c",
		"français",
		"été",
		"grpa -nonexistent",
		"leading trailing",
		"zebra",
		"sonarr",
		"-a_b",
		"-q.r.s",
		"-q.rs",
		"-q_r",
		"-r_s",
		"az",
		"ab cd",
		"ac",
		"ác",
	}

	refs := torrentRefs(torrents)
	for _, query := range queries {
		got := searchTorrents(refs, query)
		var want []*qbt.Torrent
		for _, tr := range refs {
			if referenceSearchMatches(tr, query) {
				want = append(want, tr)
			}
		}
		if len(want) == 0 {
			require.Empty(t, got, "query %q", query)
			continue
		}
		require.Equal(t, want, got, "query %q", query)
	}
}

func TestSearchTorrentsASCIIAvoidsPerTorrentNormalizationAllocs(t *testing.T) {
	refs := torrentRefs(benchTorrents(500))

	for _, query := range []string{"zzzzz nothing here", "s01e01", "some release 2160p", "some -nonexistent-tag"} {
		allocs := testing.AllocsPerRun(10, func() {
			_ = searchTorrents(refs, query)
		})
		require.Less(t, allocs, 50.0, "query %q must not allocate per torrent", query)
	}
}
