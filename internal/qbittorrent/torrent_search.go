// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"path"
	"strings"
	"unicode/utf8"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/lithammer/fuzzysearch/fuzzy"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/stringutils"
)

const maxFuzzyRank = 10

func searchTorrents(torrents []*qbt.Torrent, query string) []*qbt.Torrent {
	return searchTorrentsFor(torrents, query, false)
}

func searchTorrentsFor(torrents []*qbt.Torrent, query string, hidesHash bool) []*qbt.Torrent {
	if hidesHash && infohash.HoldsRun(query) {
		if _, err := infohash.Parse(strings.TrimSpace(query)); err != nil {
			return torrents[:0:0]
		}
	}
	search := parseTorrentSearch(query)
	if search.include != nil && hidesHash {
		search.include.wholeHashOnly = true
		search.include.wholeHash, _ = infohash.Parse(search.include.lower)
	}
	if search.include == nil && len(search.excluded) == 0 {
		return torrents
	}
	var normalizedCache map[string]string

	var matched []int
	for i, torrent := range torrents {
		row := searchRow{torrent: torrent, normalizedCache: &normalizedCache}
		exactName := len(search.excluded) > 0 && strings.EqualFold(torrent.Name, query)
		if exactName || search.matches(&row) {
			matched = append(matched, i)
		}
	}

	if len(matched) == len(torrents) {
		return torrents
	}

	filtered := make([]*qbt.Torrent, len(matched))
	for i, idx := range matched {
		filtered[i] = torrents[idx]
	}

	log.Trace().
		Str("search", query).
		Int("totalTorrents", len(torrents)).
		Int("matchedTorrents", len(filtered)).
		Msg("Search completed")

	return filtered
}

type torrentSearch struct {
	include  *includedSearch
	excluded []excludedTerm
}

func parseTorrentSearch(query string) torrentSearch {
	var search torrentSearch
	var included []string
	plain := true
	for word := range strings.FieldsSeq(query) {
		prefix, rest := word[0], word[1:]
		switch {
		case prefix == '-' || prefix == '!':
			plain = false
			if rest != "" {
				search.excluded = append(search.excluded, newExcludedTerm(rest))
			}
		case prefix == '+' && rest != "":
			plain = false
			included = append(included, rest)
		default:
			included = append(included, word)
		}
	}
	switch {
	case plain && len(included) > 0:
		search.include = new(newIncludedSearch(query))
	case len(included) > 0:
		search.include = new(newIncludedSearch(strings.Join(included, " ")))
	}
	return search
}

func (s *torrentSearch) matches(row *searchRow) bool {
	if s.include != nil && !s.include.matches(row) {
		return false
	}
	for i := range s.excluded {
		if s.excluded[i].hides(row) {
			return false
		}
	}
	return true
}

type excludedTerm struct {
	lower       string
	normalized  string
	glob        bool
	lowerFolded bool
	folded      bool
}

func newExcludedTerm(text string) excludedTerm {
	lower := strings.ToLower(text)
	normalized := normalizeForSearch(text)
	return excludedTerm{
		lower:       lower,
		normalized:  normalized,
		glob:        strings.ContainsAny(text, "*?["),
		lowerFolded: isASCIIFolded(lower),
		folded:      isASCIIFolded(normalized),
	}
}

func (t *excludedTerm) hides(row *searchRow) bool {
	if t.glob && torrentMatchesGlob(row.torrent, t.lower) {
		return true
	}
	if row.containsFold(t.lower, t.lowerFolded) {
		return true
	}
	return t.normalized != "" && t.normalized != t.lower && row.containsNormalized(t.normalized, t.folded)
}

type includedSearch struct {
	lower       string
	normalized  string
	words       []string
	glob        bool
	lowerFolded bool
	folded      bool
	couldBeHash bool

	wholeHashOnly bool
	wholeHash     infohash.Hash
}

func newIncludedSearch(text string) includedSearch {
	lower := strings.ToLower(text)
	normalized := normalizeForSearch(text)
	return includedSearch{
		lower:       lower,
		normalized:  normalized,
		words:       strings.Fields(normalized),
		glob:        strings.ContainsAny(text, "*?"),
		lowerFolded: isASCIIFolded(lower),
		folded:      isASCIIFolded(normalized),
		couldBeHash: !strings.ContainsFunc(lower, func(r rune) bool {
			return (r < '0' || r > '9') && (r < 'a' || r > 'f')
		}),
	}
}

func (s *includedSearch) matches(row *searchRow) bool {
	torrent := row.torrent
	if s.glob && torrentMatchesGlob(torrent, s.lower) {
		return true
	}
	if row.containsFold(s.lower, s.lowerFolded) {
		return true
	}
	if s.couldBeHash && s.matchesHash(torrent) {
		return true
	}
	if len(s.words) > 1 {
		if row.containsEachWord(s.words, s.folded) {
			return true
		}
	} else if !s.folded || s.normalized != s.lower || !row.allASCII() {
		if row.containsNormalized(s.normalized, s.folded) {
			return true
		}
	}
	return row.matchesFuzzy(s.normalized, s.folded)
}

func (s *includedSearch) matchesHash(torrent *qbt.Torrent) bool {
	if s.wholeHashOnly {
		return s.wholeHash.Is(torrent.Hash) || s.wholeHash.Is(torrent.InfohashV1) || s.wholeHash.Is(torrent.InfohashV2)
	}
	return stringutils.ContainsFold(torrent.Hash, s.lower) ||
		stringutils.ContainsFold(torrent.InfohashV1, s.lower) ||
		stringutils.ContainsFold(torrent.InfohashV2, s.lower)
}

type searchRow struct {
	torrent            *qbt.Torrent
	normalizedCache    *map[string]string
	normalizedName     string
	normalizedCategory string
	normalizedTags     string
	nameNormReady      bool
	catNormReady       bool
	tagsNormReady      bool
	asciiChecked       bool
	nameASCII          bool
	catASCII           bool
	tagsASCII          bool
}

func (r *searchRow) checkASCII() {
	if r.asciiChecked {
		return
	}
	torrent := r.torrent
	r.nameASCII = isASCII(torrent.Name)
	r.catASCII = isASCII(torrent.Category)
	r.tagsASCII = isASCII(torrent.Tags)
	r.asciiChecked = true
}

func (r *searchRow) allASCII() bool {
	r.checkASCII()
	return r.nameASCII && r.catASCII && r.tagsASCII
}

func (r *searchRow) containsFold(lower string, lowerFolded bool) bool {
	torrent := r.torrent
	if !lowerFolded {
		return stringutils.ContainsFold(torrent.Name, lower) ||
			stringutils.ContainsFold(torrent.Category, lower) ||
			stringutils.ContainsFold(torrent.Tags, lower)
	}
	r.checkASCII()
	if r.nameASCII {
		if containsLowerASCII(torrent.Name, lower) {
			return true
		}
	} else if stringutils.ContainsFold(torrent.Name, lower) {
		return true
	}
	if r.catASCII {
		if containsLowerASCII(torrent.Category, lower) {
			return true
		}
	} else if stringutils.ContainsFold(torrent.Category, lower) {
		return true
	}
	if r.tagsASCII {
		return containsLowerASCII(torrent.Tags, lower)
	}
	return stringutils.ContainsFold(torrent.Tags, lower)
}

func (r *searchRow) containsNormalized(normalized string, folded bool) bool {
	if normalized == "" {
		return true
	}
	if !folded {
		return strings.Contains(r.getNormalizedName(), normalized) ||
			strings.Contains(r.getNormalizedCategory(), normalized) ||
			strings.Contains(r.getNormalizedTags(), normalized)
	}
	r.checkASCII()
	torrent := r.torrent
	if r.nameASCII {
		if containsNormalizedASCII(torrent.Name, normalized) {
			return true
		}
	} else if strings.Contains(r.getNormalizedName(), normalized) {
		return true
	}
	if r.catASCII {
		if containsNormalizedASCII(torrent.Category, normalized) {
			return true
		}
	} else if strings.Contains(r.getNormalizedCategory(), normalized) {
		return true
	}
	if r.tagsASCII {
		return containsNormalizedASCII(torrent.Tags, normalized)
	}
	return strings.Contains(r.getNormalizedTags(), normalized)
}

func (r *searchRow) containsEachWord(words []string, folded bool) bool {
	if !folded {
		name := r.getNormalizedName()
		category := r.getNormalizedCategory()
		tags := r.getNormalizedTags()
		for _, word := range words {
			if !strings.Contains(name, word) &&
				!strings.Contains(category, word) &&
				!strings.Contains(tags, word) {
				return false
			}
		}
		return true
	}
	r.checkASCII()
	for _, word := range words {
		if !r.containsNormalizedWordASCII(word) {
			return false
		}
	}
	return true
}

func (r *searchRow) containsNormalizedWordASCII(word string) bool {
	torrent := r.torrent
	if r.nameASCII {
		if containsLowerASCII(torrent.Name, word) {
			return true
		}
	} else if strings.Contains(r.getNormalizedName(), word) {
		return true
	}
	if r.catASCII {
		if containsLowerASCII(torrent.Category, word) {
			return true
		}
	} else if strings.Contains(r.getNormalizedCategory(), word) {
		return true
	}
	if r.tagsASCII {
		return containsLowerASCII(torrent.Tags, word)
	}
	return strings.Contains(r.getNormalizedTags(), word)
}

func (r *searchRow) matchesFuzzy(source string, sourceFolded bool) bool {
	if sourceFolded {
		r.checkASCII()
		if r.nameASCII {
			normLen := normalizedASCIILen(r.torrent.Name)
			if normLen < len(source) || normLen-len(source) >= maxFuzzyRank {
				return false
			}
			return matchesNormalizedSubseqASCII(r.torrent.Name, source)
		}
		name := r.getNormalizedName()
		if isASCIIFolded(name) {
			if len(name) < len(source) || len(name)-len(source) >= maxFuzzyRank {
				return false
			}
			score := fuzzy.RankMatch(source, name)
			return score >= 0 && score < maxFuzzyRank
		}
		if asciiByteCount(name)-len(source) >= maxFuzzyRank {
			return false
		}
		score := rankFuzzy(source, name, true)
		return score >= 0 && score < maxFuzzyRank
	}
	name := r.getNormalizedName()
	score := rankFuzzy(source, name, false)
	return score >= 0 && score < maxFuzzyRank
}

func (r *searchRow) getNormalizedName() string {
	if !r.nameNormReady {
		r.normalizedName = normalizeForSearch(r.torrent.Name)
		r.nameNormReady = true
	}
	return r.normalizedName
}

func (r *searchRow) getNormalizedCategory() string {
	if !r.catNormReady {
		torrent := r.torrent
		r.normalizedCategory = r.normalizeCached(torrent.Category)
		r.catNormReady = true
	}
	return r.normalizedCategory
}

func (r *searchRow) getNormalizedTags() string {
	if !r.tagsNormReady {
		r.normalizedTags = r.normalizeCached(r.torrent.Tags)
		r.tagsNormReady = true
	}
	return r.normalizedTags
}

func (r *searchRow) normalizeCached(value string) string {
	if value == "" {
		return ""
	}
	cache := *r.normalizedCache
	if cache != nil {
		if cached, ok := cache[value]; ok {
			return cached
		}
	} else {
		cache = make(map[string]string)
		*r.normalizedCache = cache
	}
	normalized := normalizeForSearch(value)
	cache[value] = normalized
	return normalized
}

func torrentMatchesGlob(torrent *qbt.Torrent, patternLower string) bool {
	if matched, _ := path.Match(patternLower, strings.ToLower(torrent.Name)); matched {
		return true
	}
	if torrent.Category != "" {
		if matched, _ := path.Match(patternLower, strings.ToLower(torrent.Category)); matched {
			return true
		}
	}
	for tag := range strings.SplitSeq(strings.ToLower(torrent.Tags), ", ") {
		if matched, _ := path.Match(patternLower, strings.TrimSpace(tag)); matched {
			return true
		}
	}
	return false
}

func isASCII(s string) bool {
	for i := range len(s) {
		if s[i] >= utf8.RuneSelf {
			return false
		}
	}
	return true
}

func lowerASCII(c byte) byte {
	if c >= 'A' && c <= 'Z' {
		return c + 'a' - 'A'
	}
	return c
}

func containsLowerASCII(s, lower string) bool {
	if lower == "" {
		return true
	}
	if len(lower) > len(s) {
		return false
	}
	first := lower[0]
	limit := len(s) - len(lower)
	for i := 0; i <= limit; i++ {
		if lowerASCII(s[i]) != first {
			continue
		}
		match := true
		for j := 1; j < len(lower); j++ {
			if lowerASCII(s[i+j]) != lower[j] {
				match = false
				break
			}
		}
		if match {
			return true
		}
	}
	return false
}

func containsNormalizedASCII(raw, needle string) bool {
	if needle == "" {
		return true
	}
	if !strings.ContainsRune(needle, ' ') {
		return containsLowerASCII(raw, needle)
	}
	if len(needle) > len(raw) {
		return false
	}
	first := needle[0]
	limit := len(raw) - len(needle)
	for i := 0; i <= limit; i++ {
		if lowerASCII(raw[i]) != first {
			continue
		}
		p := i + 1
		q := 1
		for q < len(needle) {
			if needle[q] == ' ' {
				if p >= len(raw) || !isSearchSeparator(raw[p]) {
					break
				}
				p++
				for p < len(raw) && isSearchSeparator(raw[p]) {
					p++
				}
				q++
				continue
			}
			if p >= len(raw) || lowerASCII(raw[p]) != needle[q] {
				break
			}
			p++
			q++
		}
		if q == len(needle) {
			return true
		}
	}
	return false
}

func normalizedASCIILen(raw string) int {
	n := 0
	pendingSpace := false
	for i := range len(raw) {
		if isSearchSeparator(raw[i]) {
			pendingSpace = n > 0
			continue
		}
		if pendingSpace {
			n++
			pendingSpace = false
		}
		n++
	}
	return n
}

func matchesNormalizedSubseqASCII(raw, source string) bool {
	if source == "" {
		return true
	}
	q := 0
	hasToken := false
	pendingSpace := false
	for i := range len(raw) {
		c := raw[i]
		if isSearchSeparator(c) {
			pendingSpace = hasToken
			continue
		}
		if pendingSpace {
			if source[q] == ' ' {
				q++
				if q == len(source) {
					return true
				}
			}
			pendingSpace = false
		}
		hasToken = true
		if lowerASCII(c) == source[q] {
			q++
			if q == len(source) {
				return true
			}
		}
	}
	return false
}

func asciiByteCount(s string) int {
	n := 0
	for i := range len(s) {
		if s[i] < utf8.RuneSelf {
			n++
		}
	}
	return n
}

func isSearchSeparator(c byte) bool {
	switch c {
	case '.', '_', '-', '[', ']', '(', ')', '{', '}', ' ', '\t', '\n', '\v', '\f', '\r':
		return true
	}
	return false
}

func normalizeForSearch(text string) string {
	for i := range len(text) {
		if text[i] >= utf8.RuneSelf {
			return normalizeForSearchUnicode(text)
		}
	}

	var out strings.Builder
	out.Grow(len(text))
	pendingSpace := false
	for i := range len(text) {
		c := text[i]
		if isSearchSeparator(c) {
			pendingSpace = out.Len() > 0
			continue
		}
		if pendingSpace {
			out.WriteByte(' ')
			pendingSpace = false
		}
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		out.WriteByte(c)
	}
	return out.String()
}

func normalizeForSearchUnicode(text string) string {
	replacers := []string{".", "_", "-", "[", "]", "(", ")", "{", "}"}
	normalized := strings.ToLower(text)
	for _, r := range replacers {
		normalized = strings.ReplaceAll(normalized, r, " ")
	}
	return strings.Join(strings.Fields(normalized), " ")
}

func isASCIIFolded(s string) bool {
	for i := range len(s) {
		if s[i] >= utf8.RuneSelf || (s[i] >= 'A' && s[i] <= 'Z') {
			return false
		}
	}
	return true
}

func rankFuzzy(source, target string, sourceIsFolded bool) int {
	if sourceIsFolded && isASCIIFolded(target) {
		return fuzzy.RankMatch(source, target)
	}
	if len(source) <= len(target) {
		return fuzzy.RankMatchNormalizedFold(source, target)
	}
	if fuzzy.MatchNormalizedFold(source, target) {
		return 0
	}
	return -1
}
