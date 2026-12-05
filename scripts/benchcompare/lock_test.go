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
	cache := t.TempDir()
	release, err := lockMeasuring(t.Context(), cache, io.Discard)
	require.NoError(t, err)

	waiting := make(lines, 1)
	acquired := make(chan func(), 1)
	go func() {
		next, err := lockMeasuring(t.Context(), cache, waiting)
		assert.NoError(t, err)
		acquired <- next
	}()

	select {
	case line := <-waiting:
		assert.Contains(t, line, filepath.Join(cache, "measure.lock"))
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
}
