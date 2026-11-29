// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import "github.com/autobrr/qui/internal/secrets"

var notificationTargetShape = secrets.NewShape(secrets.NotificationToken, func(t NotificationTarget) NotificationTarget {
	t.URL = secrets.Scheme(t.URL)
	return t
}, "Name", "EventTypes")

func SecretShapes() []secrets.AnyShape {
	return []secrets.AnyShape{notificationTargetShape}
}
