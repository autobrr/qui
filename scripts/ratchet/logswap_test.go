// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCountLogSwaps(t *testing.T) {
	t.Parallel()
	const imports = `import "github.com/rs/zerolog/log"; `
	tests := []struct {
		name string
		src  string
		want int
	}{
		{"a swap and its restore", imports + `func f() { previous := log.Logger; log.Logger = next; defer func() { log.Logger = previous }() }`, 2},
		{"one of several targets", imports + `func f() { a, log.Logger = b, next }`, 1},
		{"a pointer to the logger", imports + `var p = &log.Logger`, 1},
		{"a renamed import", `import zl "github.com/rs/zerolog/log"; func f() { zl.Logger = next }`, 1},
		{"a read", imports + `var service = New(log.Logger)`, 0},
		{"a field of the same name", imports + `func f() { rig.Logger = next }`, 0},
		{"the log package of Go", `import "log"; func f() { log.Logger = next }`, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			n, err := countLogSwaps("x_test.go", []byte("package x\n"+tt.src+"\n"))
			require.NoError(t, err)
			require.Equal(t, tt.want, n)
		})
	}
}
