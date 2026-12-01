// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"fmt"
	"strings"
	"testing"

	"github.com/autobrr/qui/pkg/stringutils"
)

type tagPairShape struct {
	shape, sourceEpisode, candidateEpisode, sourceGroup, candidateGroup, sourceRes, candidateRes uint8
}

func tagPairName(words []string, shape, episode, group, res uint8) string {
	title := strings.Join(words, " ")
	resolution := []string{"1080p", "720p", "2160p"}[int(res)%3]
	groupName := []string{"KIRI", "NOGRP", ""}[int(group)%3]
	switch shape % 3 {
	case 0:
		name := fmt.Sprintf("%s - %02d (%s)", title, int(episode)%30+1, resolution)
		if groupName != "" {
			name = "[" + groupName + "] " + name
		}
		return name
	case 1:
		name := fmt.Sprintf("%s.S01E%02d.%s.WEB-DL.H.264", strings.Join(words, "."), int(episode)%30+1, resolution)
		if groupName != "" {
			name += "-" + groupName
		}
		return name
	default:
		name := fmt.Sprintf("%s.S01.%s.BluRay.x264", strings.Join(words, "."), resolution)
		if groupName != "" {
			name += "-" + groupName
		}
		return name
	}
}

func tagPair(m matcher, words []string, p tagPairShape) (namedRelease, namedRelease) {
	read := func(name string) namedRelease {
		release := *m.parseReleaseName(name)
		release.Sum, release.Year = "", 0
		return namedRelease{release: &release, rawName: name}
	}
	return read(tagPairName(words, p.shape, p.sourceEpisode, p.sourceGroup, p.sourceRes)),
		read(tagPairName(words, p.shape, p.candidateEpisode, p.candidateGroup, p.candidateRes))
}

func withTags(side namedRelease, sum string, year int) namedRelease {
	release := *side.release
	release.Sum, release.Year = sum, year
	side.release = &release
	return side
}

func FuzzOneSidedChecksumNeverDecidesTheMatch(f *testing.F) {
	f.Add("Azure Compass", uint8(0), uint8(5), uint8(5), uint8(0), uint8(0), uint8(0), uint8(0), uint32(1_424_466_789), int16(0), uint32(0xA1B2C3D4), uint32(1), false, false)
	f.Add("Azure Compass", uint8(0), uint8(5), uint8(5), uint8(0), uint8(0), uint8(0), uint8(0), uint32(1_424_466_789), int16(-1), uint32(0xA1B2C3D4), uint32(7), false, false)
	f.Add("Harbor Lights", uint8(1), uint8(2), uint8(2), uint8(1), uint8(1), uint8(0), uint8(0), uint32(900_000_000), int16(0), uint32(0x0BADF00D), uint32(0x10), true, false)
	f.Add("Harbor Lights", uint8(1), uint8(2), uint8(3), uint8(1), uint8(1), uint8(0), uint8(0), uint32(900_000_000), int16(0), uint32(0x0BADF00D), uint32(0x10), false, true)
	f.Add("Stone Gate", uint8(2), uint8(0), uint8(0), uint8(1), uint8(2), uint8(0), uint8(1), uint32(40_000_000), int16(0), uint32(0x12345678), uint32(2), true, true)
	f.Add("Night Owls", uint8(0), uint8(9), uint8(9), uint8(0), uint8(1), uint8(2), uint8(2), uint32(0), int16(0), uint32(0xDEADBEEF), uint32(3), false, false)
	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	f.Fuzz(func(t *testing.T, raw string, shape, sourceEpisode, candidateEpisode, sourceGroup, candidateGroup, sourceRes, candidateRes uint8, size uint32, sizeDelta int16, crc, crcFlip uint32, individualEpisodes, rescue bool) {
		words := titleWords(raw)
		if len(words) == 0 || crcFlip == 0 {
			return
		}
		source, candidate := tagPair(m, words, tagPairShape{shape, sourceEpisode, candidateEpisode, sourceGroup, candidateGroup, sourceRes, candidateRes})
		classify := func(source, candidate namedRelease) searchCandidateDecision {
			return m.classifySearchCandidate(searchCandidateInput{
				Source:                 source,
				Candidate:              candidate,
				SourceSize:             int64(size),
				CandidateSize:          max(int64(size)+int64(sizeDelta), 0),
				TolerancePercent:       5,
				FindIndividualEpisodes: individualEpisodes,
				RescueTitleMismatches:  rescue,
			})
		}
		sum, other := fmt.Sprintf("%08X", crc), fmt.Sprintf("%08X", crc^crcFlip)
		base := classify(source, candidate)
		for _, sums := range [][2]string{{sum, ""}, {"", sum}, {sum, sum}} {
			if got := classify(withTags(source, sums[0], 0), withTags(candidate, sums[1], 0)); got.Accepted != base.Accepted {
				t.Fatalf("%q against %q: accepted %t (%s), with CRC tags %q accepted %t (%s)", source.rawName, candidate.rawName, base.Accepted, base.RejectReason, sums, got.Accepted, got.RejectReason)
			}
		}
		if got := classify(withTags(source, sum, 0), withTags(candidate, other, 0)); got.Accepted {
			t.Fatalf("%q [%s] against %q [%s] is accepted", source.rawName, sum, candidate.rawName, other)
		}
	})
}

func FuzzYearOnOneNameNeverFailsTheExactSizeIdentity(f *testing.F) {
	f.Add("Azure Compass", uint8(0), uint8(5), uint8(5), uint8(0), uint8(0), uint8(0), uint8(0), uint16(2024), uint16(1))
	f.Add("Azure Compass", uint8(0), uint8(5), uint8(5), uint8(0), uint8(0), uint8(0), uint8(0), uint16(2009), uint16(15))
	f.Add("Harbor Lights", uint8(1), uint8(2), uint8(2), uint8(1), uint8(1), uint8(0), uint8(0), uint16(2024), uint16(1))
	f.Add("Stone Gate", uint8(2), uint8(0), uint8(0), uint8(1), uint8(1), uint8(1), uint8(1), uint16(1999), uint16(2))
	f.Add("Stone Gate", uint8(2), uint8(0), uint8(0), uint8(1), uint8(0), uint8(1), uint8(1), uint16(1999), uint16(2))
	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	f.Fuzz(func(t *testing.T, raw string, shape, sourceEpisode, candidateEpisode, sourceGroup, candidateGroup, sourceRes, candidateRes uint8, year, yearShift uint16) {
		words := titleWords(raw)
		if len(words) == 0 || yearShift%50 == 0 {
			return
		}
		source, candidate := tagPair(m, words, tagPairShape{shape, sourceEpisode, candidateEpisode, sourceGroup, candidateGroup, sourceRes, candidateRes})
		firstYear := 1950 + int(year)%80
		secondYear := firstYear + int(yearShift)%50
		validate := func(source, candidate namedRelease) (bool, string) {
			return m.validateExactSizeSearchIdentity(searchCandidateInput{Source: source, Candidate: candidate})
		}
		if ok, _ := validate(source, candidate); !ok {
			return
		}
		for _, years := range [][2]int{{firstYear, 0}, {0, firstYear}, {firstYear, firstYear}} {
			if ok, reason := validate(withTags(source, "", years[0]), withTags(candidate, "", years[1])); !ok {
				t.Fatalf("%q against %q passes, but with years %v fails: %s", source.rawName, candidate.rawName, years, reason)
			}
		}
		if ok, _ := validate(withTags(source, "", firstYear), withTags(candidate, "", secondYear)); ok {
			t.Fatalf("%q (%d) against %q (%d) passes", source.rawName, firstYear, candidate.rawName, secondYear)
		}
	})
}

func FuzzSeasonPackNeverMatchesASingleEpisode(f *testing.F) {
	f.Add("Harbor Lights", uint8(1), uint8(5), uint8(0), uint8(0), uint32(900_000_000), int16(0), true, false, false)
	f.Add("Harbor Lights", uint8(1), uint8(5), uint8(0), uint8(0), uint32(900_000_000), int16(0), false, false, false)
	f.Add("Harbor Lights", uint8(2), uint8(1), uint8(1), uint8(1), uint32(0), int16(0), true, true, true)
	f.Add("Azure Compass", uint8(1), uint8(12), uint8(2), uint8(0), uint32(350_000_000), int16(-4), false, true, true)
	f.Add("Stone Gate", uint8(9), uint8(30), uint8(0), uint8(2), uint32(1), int16(1), true, false, true)
	m := matcher{releaseCache: NewReleaseCache(), stringNormalizer: stringutils.NewDefaultNormalizer()}
	f.Fuzz(func(t *testing.T, raw string, season, episode, group, res uint8, size uint32, sizeDelta int16, individualEpisodes, rescue, allowMissingGroup bool) {
		words := titleWords(raw)
		if len(words) == 0 {
			return
		}
		title := strings.Join(words, ".")
		resolution := []string{"1080p", "720p", "2160p"}[int(res)%3]
		suffix := []string{"-NOGRP", "-KIRI", ""}[int(group)%3]
		seasonNumber, episodeNumber := int(season)%20+1, int(episode)%40+1
		existing := m.readName(fmt.Sprintf("%s.S%02dE%02d.%s.WEB-DL.H.264%s", title, seasonNumber, episodeNumber, resolution, suffix))
		pack := m.readName(fmt.Sprintf("%s.S%02d.%s.WEB-DL.H.264%s", title, seasonNumber, resolution, suffix))
		if !isTVEpisode(existing.release) || !isTVSeasonPack(pack.release) {
			return
		}
		decision := m.classifySearchCandidate(searchCandidateInput{
			Source:                     existing,
			Candidate:                  pack,
			SourceSize:                 int64(size),
			CandidateSize:              max(int64(size)+int64(sizeDelta), 0),
			TolerancePercent:           5,
			FindIndividualEpisodes:     individualEpisodes,
			RescueTitleMismatches:      rescue,
			AllowMissingCandidateGroup: allowMissingGroup,
		})
		if decision.Accepted {
			t.Fatalf("season pack %q matches the single episode %q as %s", pack.rawName, existing.rawName, decision.Class)
		}
	})
}
