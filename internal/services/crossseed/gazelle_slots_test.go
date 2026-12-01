// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/testutil"
)

func TestEveryClientOfOneServiceTakesItsSiteRequestSlot(t *testing.T) {
	svc := testService(t, Parts{})
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		var (
			mu       sync.Mutex
			answered = map[string][]time.Duration{}
		)
		site := testutil.ServeInProcess(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			answered[r.Host] = append(answered[r.Host], time.Since(start))
			mu.Unlock()
			_, _ = w.Write([]byte(`{"status":"success","response":{}}`))
		}))
		svc.gazelleSlots = gazellemusic.NewRequestSlots()
		svc.gazelleRoute = func(s gazellemusic.Site) gazellemusic.Route {
			return gazellemusic.Route{BaseURL: "http://" + strings.ToLower(s.SourceFlag) + ".test", Transport: site}
		}

		var wg sync.WaitGroup
		for _, host := range []string{"orpheus.network", "orpheus.network", "redacted.sh", "redacted.sh"} {
			client := svc.newGazelleClient(mustGazelleSite(t, host), "key")
			wg.Go(func() { assert.NoError(t, client.CheckKey(t.Context())) })
		}
		wg.Wait()

		for _, times := range answered {
			slices.Sort(times)
		}
		require.Equal(t, map[string][]time.Duration{
			"ops.test": {0, 4615384616 * time.Nanosecond},
			"red.test": {0, time.Second},
		}, answered)
	})
}
