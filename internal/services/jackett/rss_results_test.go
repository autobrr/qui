// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package jackett

import (
	"encoding/xml"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	gojackett "github.com/autobrr/qui/pkg/gojackett"
)

func convertRssFixture(t *testing.T, items string) []Result {
	t.Helper()

	var rss gojackett.Rss
	body := `<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel><title>Example</title>` + items + `</channel></rss>`
	require.NoError(t, xml.Unmarshal([]byte(body), &rss))

	return (&Client{}).convertRssToResults(rss)
}

func TestConvertRssToResultsPublishDate(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		pubDate string
		want    time.Time
	}{
		{
			name:    "numeric zone",
			pubDate: "Tue, 03 Feb 2026 04:05:06 +0200",
			want:    time.Date(2026, time.February, 3, 2, 5, 6, 0, time.UTC),
		},
		{
			name:    "named zone falls back to RFC1123",
			pubDate: "Tue, 03 Feb 2026 04:05:06 GMT",
			want:    time.Date(2026, time.February, 3, 4, 5, 6, 0, time.UTC),
		},
		{
			name:    "unparseable date stays zero",
			pubDate: "yesterday",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			results := convertRssFixture(t, `<item><title>Example.Show.S01E01.1080p.WEB-DL-GRP</title><pubDate>`+tt.pubDate+`</pubDate></item>`)
			require.Len(t, results, 1)
			assert.True(t, tt.want.Equal(results[0].PublishDate), "got %v, want %v", results[0].PublishDate, tt.want)
		})
	}
}

func TestConvertRssToResultsUploadVolumeFactor(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name  string
		value string
		want  float64
	}{
		{name: "parsed value", value: "2", want: 2},
		{name: "unparseable value keeps default", value: "double", want: 1},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			results := convertRssFixture(t, `<item><title>Example.Show.S01E01.1080p.WEB-DL-GRP</title><torznab:attr name="uploadvolumefactor" value="`+tt.value+`"/></item>`)
			require.Len(t, results, 1)
			assert.InDelta(t, tt.want, results[0].UploadVolumeFactor, 0)
			assert.Equal(t, tt.value, results[0].Attributes["uploadvolumefactor"])
		})
	}
}
