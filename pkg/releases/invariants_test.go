// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package releases

import (
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/autobrr/rls"
)

func releaseView(release *rls.Release) string {
	var b strings.Builder
	value := reflect.ValueOf(*release)
	for i := range value.NumField() {
		if field := value.Type().Field(i); field.IsExported() {
			fmt.Fprintf(&b, "%s=%#v\n", field.Name, value.Field(i).Interface())
		}
	}
	for _, tag := range release.Tags() {
		fmt.Fprintf(&b, "tag %v %o\n", tag, tag)
	}
	return b.String()
}

func invalidUTF8Field(release *rls.Release) string {
	value := reflect.ValueOf(*release)
	for i := range value.NumField() {
		field := value.Type().Field(i)
		if !field.IsExported() {
			continue
		}
		switch v := value.Field(i).Interface().(type) {
		case string:
			if !utf8.ValidString(v) {
				return field.Name
			}
		case []string:
			if slices.ContainsFunc(v, func(s string) bool { return !utf8.ValidString(s) }) {
				return field.Name
			}
		}
	}
	return ""
}

var sharedFuzzParser = NewParser(time.Hour)

func FuzzParserGivesTheSameReleaseFromItsCacheAsAFreshParser(f *testing.F) {
	for _, seed := range [][2]string{
		{"Harbor.Watch.S01E02.The.Quiet.Tide.2160p.WEB-DL.DDP5.1.DV.HDR.H.265-FAKEGRP", ""},
		{"Quiet Harbour AKA Stiller Hafen 1987 France [Quiet.Harbour.1987.DVDRip.x264-FAKEGRP.mkv]", "Quiet.Harbour.1987.DVDRip.x264-FAKEGRP.mkv"},
		{"Still Waters 1957 Czech Republic [Still.Waters.1957]", "Still.Waters.1957"},
		{"Harbor.Watch.S01E01-E03.1080p.WEB.h264-FAKEGRP", ""},
		{"Fake.Title.2020.UHD.BluRay.2160p.HDR10Plus.HEVC-FAKEGRP", ""},
		{"Movie.\xe1.2024.2160p.BluRay.x265-FAKEGRP.mkv", ""},
		{"ABCD-123 Fake Title XXX", ""},
		{"", ""},
	} {
		f.Add(seed[0], seed[1])
	}
	f.Fuzz(func(t *testing.T, name, primer string) {
		sharedFuzzParser.Parse(primer)
		got := sharedFuzzParser.Parse(name)
		fresh := NewParser(time.Hour)
		defer fresh.Close()
		want := releaseView(fresh.Parse(name))
		if view := releaseView(got); view != want {
			t.Fatalf("Parse(%q) after Parse(%q) gave\n%s\nbut a fresh parser gives\n%s", name, primer, view, want)
		}
		if view := releaseView(sharedFuzzParser.Parse(" " + name + "\t")); view != want {
			t.Fatalf("Parse of %q with spaces around it gave\n%s\nbut without them\n%s", name, view, want)
		}
		if field := invalidUTF8Field(got); field != "" {
			t.Fatalf("Parse(%q).%s is not valid UTF-8", name, field)
		}
		if got.Episode != 0 && IsEpisodeRange(got) {
			t.Fatalf("Parse(%q) keeps episode %d of an episode range", name, got.Episode)
		}
		if !slices.Equal(NormalizeHDRTags(got.HDR), got.HDR) {
			t.Fatalf("Parse(%q).HDR = %q is not normalized", name, got.HDR)
		}
		if contentType := DetermineContentType(got).ContentType; !slices.Contains(ContentTypes, contentType) {
			t.Fatalf("DetermineContentType(Parse(%q)) = %q, which is not a listed content type", name, contentType)
		}
	})
}

func FuzzNormalizeHDRTagsIsIdempotentAndDropsHDR10BesideHDR10Plus(f *testing.F) {
	f.Add("hdr10plus\nHDR10\ndolby vision\n hlg ")
	f.Add("DoVi\nDV\nhdr\nunknown-tag")
	f.Add("")
	f.Fuzz(func(t *testing.T, joined string) {
		tags := strings.Split(joined, "\n")
		once := NormalizeHDRTags(tags)
		if twice := NormalizeHDRTags(once); !slices.Equal(once, twice) {
			t.Fatalf("NormalizeHDRTags(%q) = %q, and again gives %q", tags, once, twice)
		}
		if !slices.IsSorted(once) || len(slices.Compact(slices.Clone(once))) != len(once) {
			t.Fatalf("NormalizeHDRTags(%q) = %q is not sorted and unique", tags, once)
		}
		if slices.Contains(once, "HDR10+") && slices.Contains(once, "HDR10") {
			t.Fatalf("NormalizeHDRTags(%q) = %q keeps HDR10 beside HDR10+", tags, once)
		}
	})
}
