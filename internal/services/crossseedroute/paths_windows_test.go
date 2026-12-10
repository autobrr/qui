// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseedroute

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/autobrr/qui/internal/fsops"
)

func TestRoutePathsOnWindowsHost(t *testing.T) {
	t.Parallel()

	routeRows := oneRow(`C:\data\torrents`, "/mnt/data")
	got, ok := ToCrossSeed(fsops.HostPaths, routeRows, `C:\data\torrents\`, `C:\data\torrents\tv\Show`)
	assert.True(t, ok)
	assert.Equal(t, "/mnt/data/tv/Show", got)

	back, row := FromCrossSeed(fsops.HostPaths, routeRows, "/mnt/data/tv/Show")
	assert.Equal(t, 0, row)
	assert.Equal(t, `C:\data\torrents\tv\Show`, back)
}
