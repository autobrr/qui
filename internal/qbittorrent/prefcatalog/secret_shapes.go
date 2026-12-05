// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package prefcatalog

import (
	jsonv1 "encoding/json"
	"encoding/json/v2"
	"fmt"
	"slices"
	"strings"

	"github.com/autobrr/qui/internal/secrets"
)

var trackerLineKeys = []string{"add_trackers", "add_trackers_url", "add_trackers_url_list"}

var fieldShape = secrets.NewRawShape(secrets.TrackerPasskey, func(f Field) ([]byte, error) {
	if slices.Contains(trackerLineKeys, f.Key) {
		var value string
		if err := json.Unmarshal(f.Value, &value); err != nil {
			return nil, fmt.Errorf("read %s: %w", f.Key, err)
		}
		lines := strings.Split(value, "\n")
		for i, line := range lines {
			lines[i] = secrets.Origin(line)
		}
		hidden, err := json.Marshal(strings.Join(lines, "\n"))
		if err != nil {
			return nil, fmt.Errorf("write %s: %w", f.Key, err)
		}
		f.Value = hidden
	}
	return json.Marshal(f, jsonv1.DefaultOptionsV1())
})

func SecretShapes() []secrets.AnyShape {
	return []secrets.AnyShape{fieldShape}
}
