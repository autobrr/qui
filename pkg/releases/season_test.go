// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package releases

import (
	"testing"

	"github.com/autobrr/rls"
	"github.com/stretchr/testify/require"
)

func TestSeasonNeedsFiles(t *testing.T) {
	parser := NewDefaultParser()
	t.Cleanup(parser.Close)
	for _, name := range []string{
		"Copper.Season.2.2008.1080p.AMZN.WEB-DL.DDP5.1.H.264-MOCK.mkv",
		"Stone SEASON 3 (2010) 1080p WEB-DL-MOCK",
		"Stone_Season_02_2008_1080p_WEB-DL-MOCK",
	} {
		require.True(t, SeasonNeedsFiles(parser.Parse(name)), name)
	}
	for _, name := range []string{
		"Copper.S02.2008.1080p.WEB-DL-MOCK",
		"Copper.2008.Season.2.1080p.WEB-DL-MOCK",
		"Copper.Season.2.1080p.WEB-DL-MOCK",
		"Copper.Season.2.2008.01.04.1080p.WEB-DL-MOCK",
		"Copper.Seasons.1-2.2008.1080p.WEB-DL-MOCK",
		"Copper.S02E00.2008.1080p.WEB-DL-MOCK",
		"Copper.S02E01E02.2008.1080p.WEB-DL-MOCK",
		"Copper.Season.2.E03.2008.1080p.WEB-DL-MOCK",
	} {
		require.False(t, SeasonNeedsFiles(parser.Parse(name)), name)
	}
}

func TestResolveSeasonUsesFilesWithoutChangingTheNameCache(t *testing.T) {
	const name = "Copper.Season.2.2008.1080p.AMZN.WEB-DL.DDP5.1.H.264-MOCK"
	parser := NewDefaultParser()
	t.Cleanup(parser.Close)
	raw := parser.Parse(name)
	movie := parser.ResolveSeason(raw, []string{name + ".mkv", "Copper-Sample.mkv", "Samples/trailer.mkv", "Extras/another.mkv", "poster.jpg", "Copper.S02E01.srt"})
	require.NotNil(t, movie.Release)
	require.Equal(t, "Copper Season 2", movie.Release.Title)
	require.Equal(t, rls.Movie, movie.Release.Type)
	require.False(t, movie.Release.HasSeason())
	require.Equal(t, raw.Year, movie.Release.Year)
	require.Equal(t, raw.Group, movie.Release.Group)
	require.Equal(t, raw.Audio, movie.Release.Audio)
	require.Equal(t, raw.Codec, movie.Release.Codec)
	require.Equal(t, raw.Source, movie.Release.Source)
	require.False(t, movie.ConfirmedPack())
	tv := parser.ResolveSeason(parser.Parse(name), []string{"Copper Season 2/Copper.S02E01-E03.1080p.WEB-DL-MOCK.mkv", "S02E05.MKV", "Extra/Copper.S02E07.srt"})
	require.True(t, tv.ConfirmedPack())
	require.Same(t, raw, tv.Release)
	require.Equal(t, "Copper", tv.Release.Title)
	require.Equal(t, 2, tv.Release.Series)
	require.True(t, tv.Contains(2))
	require.True(t, tv.Contains(5))
	require.False(t, tv.Contains(4))
	inherited := parser.ResolveSeason(raw, []string{"Copper.E03.mkv", "Copper.E01.mkv"})
	require.True(t, inherited.ConfirmedPack())
	require.True(t, inherited.Covers(parser.Parse("Copper.S02E03")))
	require.False(t, inherited.Covers(parser.Parse("Copper.S02E01-E03.1080p.WEB-DL-MOCK")))
	absolute := parser.ResolveSeason(raw, []string{"Copper - 25.mkv", "Copper - 26.mkv"})
	require.True(t, absolute.ConfirmedPack())
	require.False(t, absolute.Contains(25))
	for _, files := range [][]string{
		nil,
		{"sample.mkv", "Extras/feature.mkv"},
		{"Copper.S02E01.mkv"},
		{"Copper.S02E01-E03.1080p.WEB-DL-MOCK.mkv"},
		{"Copper.S02E01.mkv", "Copper.S02E01.mp4"},
		{"Copper.S02E01.mkv", "Copper.S03E02.mkv"},
		{"Copper.E01.mkv", "Copper.S00E02.mkv"},
		{"Copper.E01.mkv", "Copper.S02E02.S00E03.mkv"},
		{"Copper.S02E01.mkv", "Copper - 26.mkv"},
		{"River.S02E01.mkv", "River.S02E02.mkv"},
		{"Copper.S02E01E02.mkv", "feature.mkv"},
		{"feature.mkv", "feature.avi"},
	} {
		read := parser.ResolveSeason(raw, files)
		require.Nil(t, read.Release, "inconclusive files %q", files)
	}
}
