// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package debounce

import (
	"runtime"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

func TestDebouncer_Stop(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		d := New(100 * time.Millisecond)

		executions := make(chan bool, 2)
		d.Do(func() {
			executions <- true
		})

		d.Stop()

		d.Do(func() {
			executions <- true
		})

		<-executions
		<-executions
	})
}

func TestDebouncer_StopNoPanicWhileDoInFlight(t *testing.T) {
	const attempts = 2000
	const workers = 64

	for attempt := range attempts {
		d := New(0)
		panicCh := make(chan any, workers)
		var wg sync.WaitGroup
		wg.Add(workers)
		start := make(chan struct{})

		for range workers {
			go func() {
				defer wg.Done()
				<-start
				defer func() {
					if r := recover(); r != nil {
						select {
						case panicCh <- r:
						default:
						}
					}
				}()
				d.Do(func() {})
			}()
		}

		close(start)
		runtime.Gosched()
		d.Stop()
		wg.Wait()

		if len(panicCh) > 0 {
			t.Fatalf("send on closed channel panic observed when stopping debouncer (attempt %d)", attempt)
		}
	}
}
