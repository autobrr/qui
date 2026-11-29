// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import "github.com/autobrr/qui/internal/secrets"

var localMatchShape = secrets.NewShape(secrets.TrackerPasskey, func(m LocalMatch) LocalMatch {
	m.Tracker = secrets.Origin(m.Tracker)
	return m
}, "InstanceName", "Hash", "Name", "SavePath", "ContentPath", "Category", "Tags", "State", "TrackerHealth", "MatchType")

func SecretShapes() []secrets.AnyShape {
	return []secrets.AnyShape{localMatchShape}
}
