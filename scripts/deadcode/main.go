// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
)

var operatingSystems = []string{"linux", "windows"}

type deadPackage struct {
	Path  string
	Funcs []deadFunc
}

type deadFunc struct {
	Name     string
	Position struct {
		File string
		Line int
	}
}

func main() {
	os.Exit(check())
}

func check() int {
	dir, err := os.MkdirTemp("", "qui-deadcode-")
	if err != nil {
		return fail(err)
	}
	defer os.RemoveAll(dir)
	tool := filepath.Join(dir, "deadcode")
	if runtime.GOOS == "windows" {
		tool += ".exe"
	}
	if out, err := exec.CommandContext(context.Background(), "go", "build", "-o", tool, "golang.org/x/tools/cmd/deadcode").CombinedOutput(); err != nil {
		return fail(fmt.Errorf("build deadcode: %w\n%s", err, out))
	}

	reports := make([][]deadPackage, len(operatingSystems))
	errs := make([]error, len(operatingSystems))
	var wg sync.WaitGroup
	for i, goos := range operatingSystems {
		wg.Go(func() {
			reports[i], errs[i] = run(tool, goos)
		})
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		return fail(err)
	}

	dead := unreachable(reports)
	if len(dead) == 0 {
		return 0
	}
	for _, line := range dead {
		fmt.Println(line)
	}
	fmt.Fprintf(os.Stderr, "deadcode: no main package and no test reaches the functions above on %s. Delete them, or call them from the code that needs them.\n", strings.Join(operatingSystems, " or "))
	return 1
}

func fail(err error) int {
	fmt.Fprintln(os.Stderr, "deadcode:", err)
	return 2
}

func run(tool, goos string) ([]deadPackage, error) {
	var stdout, stderr bytes.Buffer
	cmd := exec.CommandContext(context.Background(), tool, "-test", "-json", "./...")
	cmd.Env = append(os.Environ(), "GOOS="+goos, "CGO_ENABLED=0")
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("GOOS=%s: %w\n%s", goos, err, stderr.Bytes())
	}
	var pkgs []deadPackage
	if err := json.Unmarshal(stdout.Bytes(), &pkgs); err != nil {
		return nil, fmt.Errorf("GOOS=%s: read the report: %w", goos, err)
	}
	return pkgs, nil
}

func unreachable(reports [][]deadPackage) []string {
	if len(reports) == 0 {
		return nil
	}
	seen := map[string]int{}
	lines := map[string][]string{}
	for _, pkgs := range reports {
		keys := map[string]bool{}
		for _, pkg := range pkgs {
			for _, fn := range pkg.Funcs {
				if strings.HasSuffix(fn.Position.File, "_test.go") {
					continue
				}
				key := pkg.Path + "." + fn.Name
				keys[key] = true
				lines[key] = append(lines[key], fmt.Sprintf("%s:%d: %s is unreachable", fn.Position.File, fn.Position.Line, fn.Name))
			}
		}
		for key := range keys {
			seen[key]++
		}
	}
	var out []string
	for key, n := range seen {
		if n == len(reports) {
			out = append(out, lines[key]...)
		}
	}
	slices.Sort(out)
	return slices.Compact(out)
}
