// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"go/ast"
	"go/parser"
	"go/token"
	"strings"
)

const logSwapLinter = "logswap"

func logSwapCounts() (map[string]int, error) {
	got := map[string]int{}
	err := eachTrackedGoFile(func(path string, src []byte) error {
		owner := strings.HasPrefix(path, "internal/testutil/logbudget/") || strings.HasPrefix(path, "internal/config/")
		if owner || !strings.HasSuffix(path, "_test.go") && !strings.HasPrefix(path, "internal/testutil/") {
			return nil
		}
		n, err := countLogSwaps(path, src)
		if n > 0 {
			got[path] = n
		}
		return err
	})
	return got, err
}

func countLogSwaps(path string, src []byte) (int, error) {
	f, err := parser.ParseFile(token.NewFileSet(), path, src, parser.SkipObjectResolution)
	if err != nil {
		return 0, err
	}
	logPkg := importName(f, "github.com/rs/zerolog/log")
	if logPkg == "" {
		return 0, nil
	}
	isGlobal := func(e ast.Expr) bool { return isSelector(ast.Unparen(e), logPkg, "Logger") }
	n := 0
	ast.Inspect(f, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.AssignStmt:
			for _, target := range node.Lhs {
				if isGlobal(target) {
					n++
				}
			}
		case *ast.UnaryExpr:
			if node.Op == token.AND && isGlobal(node.X) {
				n++
			}
		}
		return true
	})
	return n, nil
}
