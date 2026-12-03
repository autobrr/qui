// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"cmp"
	"slices"

	"github.com/autobrr/qui/internal/models"
)

func storedOrder(rules ...*models.Automation) runOrder {
	return orderRun(slices.SortedFunc(slices.Values(rules), func(a, b *models.Automation) int {
		return cmp.Or(cmp.Compare(a.SortOrder, b.SortOrder), cmp.Compare(a.ID, b.ID))
	}))
}
