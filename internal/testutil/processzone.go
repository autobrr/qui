// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package testutil

import (
	"os"
	"os/exec"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

const processZoneEnv = "QUI_TEST_PROCESS_ZONE"

func RunInEachProcessZone(t *testing.T, zones []string, check func(t *testing.T)) {
	t.Helper()
	for _, zone := range zones {
		t.Run(zone, func(t *testing.T) {
			if os.Getenv(processZoneEnv) == zone {
				loc, err := time.LoadLocation(zone)
				require.NoError(t, err)
				time.Local = loc
				check(t)
				return
			}
			levels := strings.Split(t.Name(), "/")
			for i, level := range levels {
				levels[i] = "^" + regexp.QuoteMeta(level) + "$"
			}
			cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run="+strings.Join(levels, "/"), "-test.count=1", "-test.timeout=5m", "-test.v") //nolint:gosec // G204: re-runs this test binary, selecting the test by its own name.
			cmd.Env = append(os.Environ(), processZoneEnv+"="+zone)
			out, err := cmd.CombinedOutput()
			require.NoError(t, err, "the run in %s:\n%s", zone, out)
			if strings.Contains(string(out), "--- SKIP: "+t.Name()+" (") {
				t.Skipf("the run in %s skipped:\n%s", zone, out)
			}
			require.Contains(t, string(out), "--- PASS: "+t.Name()+" (", "the run in %s ran no test:\n%s", zone, out)
		})
	}
}
