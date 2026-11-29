// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"io"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type lines chan string

func (l lines) Write(p []byte) (int, error) {
	l <- string(p)
	return len(p), nil
}

func TestASecondRunWaitsUntilTheFirstStopsMeasuring(t *testing.T) {
	tests := []struct {
		name     string
		override bool
	}{
		{name: "the lock file in the cache"},
		{name: "the lock file that BENCHCOMPARE_LOCK names", override: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			first, second := t.TempDir(), t.TempDir()
			want := filepath.Join(second, "measure.lock")
			t.Setenv(lockEnv, "")
			if tt.override {
				want = filepath.Join(t.TempDir(), "agents.lock")
				t.Setenv(lockEnv, want)
			} else {
				first = second
			}
			release, err := lockMeasuring(t.Context(), first, io.Discard)
			require.NoError(t, err)

			waiting := make(lines, 1)
			acquired := make(chan func(), 1)
			go func() {
				next, err := lockMeasuring(t.Context(), second, waiting)
				assert.NoError(t, err)
				acquired <- next
			}()

			select {
			case line := <-waiting:
				assert.Contains(t, line, want)
				assert.Contains(t, line, lockEnv)
			case <-acquired:
				t.Fatal("the second run measures while the first one holds the lock")
			}
			select {
			case <-acquired:
				t.Fatal("the second run measures while the first one holds the lock")
			default:
			}
			release()
			(<-acquired)()
		})
	}
}
