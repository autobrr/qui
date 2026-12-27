// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"net/http"
	"testing"

	"github.com/rs/zerolog"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/logbudget"
)

func TestAReadRequestWritesNoLineAboveTrace(t *testing.T) {
	const requests = 3
	rig := newSecretsRig(t)
	cookie := rig.sessionCookie(t)

	read := 0
	for _, route := range rig.routes {
		if route.Method != http.MethodGet || walkRequests[route].streamEvent != "" {
			continue
		}
		wroteIn := map[logbudget.Line]int{}
		answered := true
		for range requests {
			lines := logbudget.Count(t, func() {
				status, _ := rig.answer(t, route, "", cookie)
				answered = answered && status >= 200 && status < 300
			})
			for line := range lines {
				wroteIn[line]++
			}
		}
		if !answered {
			continue
		}
		read++
		for line, times := range wroteIn {
			level, err := zerolog.ParseLevel(line.Level)
			require.NoError(t, err)
			assert.False(t, level >= zerolog.DebugLevel && times == requests,
				"GET %s writes %q at %s on each request. Write it at TRACE (docs/standards/logging.md)", route.Path, line.Message, line.Level)
		}
	}
	require.GreaterOrEqual(t, read, 100)
}
