// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"slices"
	"testing"
)

func pkg(path string, funcs ...deadFunc) deadPackage {
	return deadPackage{Path: path, Funcs: funcs}
}

func fn(name, file string, line int) deadFunc {
	f := deadFunc{Name: name}
	f.Position.File = file
	f.Position.Line = line
	return f
}

func TestUnreachableReportsOnlyNonTestFunctionsDeadOnEveryOS(t *testing.T) {
	linux := []deadPackage{
		pkg("example.test/a",
			fn("Dead", "a/a.go", 3),
			fn("onlyLinuxDead", "a/a.go", 9),
			fn("stub.method", "a/a_test.go", 12),
		),
	}
	windows := []deadPackage{
		pkg("example.test/a",
			fn("Dead", "a/a.go", 3),
			fn("stub.method", "a/a_test.go", 12),
		),
		pkg("example.test/b", fn("onlyWindowsDead", "b/b_windows.go", 5)),
	}

	got := unreachable([][]deadPackage{linux, windows})

	want := []string{"a/a.go:3: Dead is unreachable"}
	if !slices.Equal(got, want) {
		t.Fatalf("unreachable() = %q, want %q", got, want)
	}
}

func TestUnreachableCountsAFunctionOncePerOS(t *testing.T) {
	linux := []deadPackage{
		pkg("example.test/a", fn("Twice", "a/a.go", 3)),
		pkg("example.test/a", fn("Twice", "a/a.go", 3)),
	}

	if got := unreachable([][]deadPackage{linux, nil}); len(got) != 0 {
		t.Fatalf("unreachable() = %q, want nothing: Windows did not report the function", got)
	}
}

func TestUnreachableNamesEachFileOfAFunctionDeadOnEveryOS(t *testing.T) {
	linux := []deadPackage{pkg("example.test/a", fn("split", "a/split_unix.go", 4))}
	windows := []deadPackage{pkg("example.test/a", fn("split", "a/split_windows.go", 4))}

	got := unreachable([][]deadPackage{linux, windows})

	want := []string{"a/split_unix.go:4: split is unreachable", "a/split_windows.go:4: split is unreachable"}
	if !slices.Equal(got, want) {
		t.Fatalf("unreachable() = %q, want %q", got, want)
	}
}
