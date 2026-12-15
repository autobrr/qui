// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package releases

import (
	"math"
	"path"
	"slices"
	"strings"

	"github.com/autobrr/rls"

	"github.com/autobrr/qui/pkg/stringutils"
)

type SeasonRead struct {
	Release  *rls.Release
	Absolute bool
	episodes []int
}

func (r SeasonRead) ConfirmedPack() bool {
	return r.Absolute || len(r.episodes) > 0
}

func (r SeasonRead) Contains(number int) bool {
	_, found := slices.BinarySearch(r.episodes, number)
	return found
}

func (r SeasonRead) Covers(episode *rls.Release) bool {
	wanted := episode.SeriesEpisodes()
	for _, pair := range wanted {
		if !r.Contains(pair[1]) || pair[0] != r.Release.Series {
			return false
		}
	}
	return len(wanted) > 0
}

func SeasonNeedsFiles(r *rls.Release) bool {
	if r == nil || r.Series == 0 || r.Year == 0 || r.Month != 0 || r.Title == "" || r.HasEpisode() {
		return false
	}
	found := false
	for _, tag := range r.Tags() {
		switch {
		case tag.Is(rls.TagTypeSeries):
			if found || !writtenSeason(tag) {
				return false
			}
			found = true
		case found && !tag.Is(rls.TagTypeDelim, rls.TagTypeWhitespace):
			return tag.Is(rls.TagTypeDate) && len(r.Seasons()) == 1
		}
	}
	return false
}

func writtenSeason(tag rls.Tag) bool {
	text := tag.As(rls.TagTypeText, nil).Text()
	return len(text) > len("season") && strings.EqualFold(text[:len("season")], "season")
}

func SeasonlessFilesPerSeason(season, lowestEpisode int) bool {
	return season >= 2 && lowestEpisode == 1
}

func (p *Parser) ResolveSeason(r *rls.Release, names []string) SeasonRead {
	if !SeasonNeedsFiles(r) {
		return SeasonRead{Release: r}
	}
	var episodes []int
	lowestSeasonless := math.MaxInt
	explicitSeason := false
	videos := 0
	feature := false
	for _, name := range names {
		name = strings.TrimSpace(name)
		lower := strings.ToLower(name)
		if !IsVideoExtension(path.Ext(lower)) || IsExtra(lower) {
			continue
		}
		videos++
		file := p.Parse(path.Base(name))
		if !file.HasEpisode() {
			feature = true
			continue
		}
		if file.Title != "" && stringutils.NormalizeForMatching(file.Title) != stringutils.NormalizeForMatching(r.Title) {
			return SeasonRead{}
		}
		hasSeason := file.HasSeason()
		if hasSeason && file.Series != r.Series {
			return SeasonRead{}
		}
		for _, pair := range file.SeriesEpisodes() {
			switch {
			case !hasSeason:
				lowestSeasonless = min(lowestSeasonless, pair[1])
			case pair[0] != r.Series:
				return SeasonRead{}
			default:
				explicitSeason = true
			}
			episodes = append(episodes, pair[1])
		}
	}
	slices.Sort(episodes)
	episodes = slices.Compact(episodes)
	if videos == 1 && feature {
		return SeasonRead{Release: SeasonAsTitle(r)}
	}
	if feature || videos < 2 || len(episodes) < 2 {
		return SeasonRead{}
	}
	if lowestSeasonless != math.MaxInt && !SeasonlessFilesPerSeason(r.Series, lowestSeasonless) {
		if explicitSeason {
			return SeasonRead{}
		}
		return SeasonRead{Release: r, Absolute: true}
	}
	return SeasonRead{Release: r, episodes: episodes}
}

func SeasonAsTitle(r *rls.Release) *rls.Release {
	name := r.String()
	tags, end := rls.ParseTagsString(name)
	for i, tag := range tags {
		if tag.Is(rls.TagTypeSeries) && writtenSeason(tag) {
			tags[i] = tag.As(rls.TagTypeText, nil)
		}
	}
	movie := buildRelease(name, tags, end)
	movie.Type = rls.Movie
	return movie
}
