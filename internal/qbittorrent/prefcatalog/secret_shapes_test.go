// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package prefcatalog

import (
	"encoding/json"
	"encoding/json/jsontext"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/secrets"
)

var shapeTestEncoder = secrets.NewEncoder(SecretShapes()...)

func TestFieldShapeHidesEachTrackerLine(t *testing.T) {
	t.Parallel()
	const lines = `"https://tracker.example.invalid/made-up-key/announce\n\nudp://<b>&tracker.example.invalid:1337/announce?passkey=made-up-key\n** [DHT] **\nnot a link\nhttps://träcker.example.invalid/ü/made-up-key/announce"`
	const hidden = `"https://tracker.example.invalid\n\nudp://<b>&tracker.example.invalid:1337\n** [DHT] **\n\nhttps://träcker.example.invalid"`
	for _, tc := range []struct {
		name         string
		full, hidden Field
	}{
		{
			"manual tracker lines",
			Field{Key: "add_trackers", Value: jsontext.Value(lines), Section: "<Trackers> é"},
			Field{Key: "add_trackers", Value: jsontext.Value(hidden), Section: "<Trackers> é"},
		},
		{
			"the URL of the tracker list",
			Field{Key: "add_trackers_url", Value: jsontext.Value(`"https://lists.example.invalid/made-up-key/trackers.txt"`)},
			Field{Key: "add_trackers_url", Value: jsontext.Value(`"https://lists.example.invalid"`)},
		},
		{
			"the fetched tracker list",
			Field{Key: "add_trackers_url_list", Value: jsontext.Value(lines), ReadOnly: true},
			Field{Key: "add_trackers_url_list", Value: jsontext.Value(hidden), ReadOnly: true},
		},
		{
			"another preference that holds a link",
			Field{Key: "save_path", Value: jsontext.Value(`"https://tracker.example.invalid/made-up-key/<é>"`), Options: []any{"<a>", 1}},
			Field{Key: "save_path", Value: jsontext.Value(`"https://tracker.example.invalid/made-up-key/<é>"`), Options: []any{"<a>", 1}},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			want, err := json.Marshal([]Field{tc.hidden})
			require.NoError(t, err)
			got, err := shapeTestEncoder.Marshal(secrets.Audience{}, []Field{tc.full})
			require.NoError(t, err)
			require.Equal(t, string(want), string(got))

			want, err = json.Marshal(tc.full)
			require.NoError(t, err)
			got, err = shapeTestEncoder.Marshal(secrets.Full(), tc.full)
			require.NoError(t, err)
			require.Equal(t, string(want), string(got))
		})
	}
}

func TestFieldShapeFailsTheEncodeForATrackerLineItCannotRead(t *testing.T) {
	t.Parallel()
	for _, value := range []string{`5`, `["https://tracker.example.invalid/made-up-key/announce"]`} {
		got, err := shapeTestEncoder.Marshal(secrets.Audience{}, []Field{{Key: "add_trackers", Value: jsontext.Value(value)}})
		require.Error(t, err, value)
		require.NotContains(t, string(got), "made-up-key")
	}
}
