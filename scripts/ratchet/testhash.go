// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"go/ast"
	"go/parser"
	"go/token"
	"slices"
	"strconv"
	"strings"

	"github.com/autobrr/qui/pkg/infohash"
)

const testHashLinter = "testhash"

var otherHashWords = []string{"field", "key", "password", "patterns", "pseudo", "release", "short", "title", "user"}

func testHashCounts() (map[string]int, error) {
	got := map[string]int{}
	err := eachTrackedGoFile(func(path string, src []byte) error {
		if !strings.HasSuffix(path, "_test.go") {
			return nil
		}
		n, err := countTestHashes(path, src)
		if n > 0 {
			got[path] = n
		}
		return err
	})
	return got, err
}

func countTestHashes(path string, src []byte) (int, error) {
	f, err := parser.ParseFile(token.NewFileSet(), path, src, parser.SkipObjectResolution)
	if err != nil {
		return 0, err
	}
	n := 0
	ast.Inspect(f, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.KeyValueExpr:
			n += rejectedUnder(keyName(node.Key), node.Value)
		case *ast.AssignStmt:
			if len(node.Lhs) != len(node.Rhs) {
				return true
			}
			for i, target := range node.Lhs {
				n += rejectedUnder(targetName(target), node.Rhs[i])
			}
		case *ast.ValueSpec:
			for i, name := range node.Names {
				if i < len(node.Values) {
					n += rejectedUnder(name.Name, node.Values[i])
				}
			}
		}
		return true
	})
	return n, nil
}

func rejectedUnder(name string, value ast.Expr) int {
	switch {
	case keyedByHash(name):
		return rejectedHashKeys(value)
	case namesTorrentHash(name):
		return rejectedHashes(value)
	}
	return 0
}

func keyName(key ast.Expr) string {
	switch key := key.(type) {
	case *ast.Ident:
		return key.Name
	case *ast.BasicLit:
		if s, err := strconv.Unquote(key.Value); err == nil {
			return s
		}
	}
	return ""
}

func targetName(target ast.Expr) string {
	switch target := target.(type) {
	case *ast.Ident:
		return target.Name
	case *ast.SelectorExpr:
		return target.Sel.Name
	}
	return ""
}

func namesTorrentHash(name string) bool {
	name = strings.ToLower(strings.ReplaceAll(name, "_", ""))
	name = strings.TrimSuffix(strings.TrimSuffix(name, "v1"), "v2")
	owner, ok := strings.CutSuffix(name, "hashes")
	if !ok {
		if owner, ok = strings.CutSuffix(name, "hash"); !ok {
			return false
		}
	}
	return !slices.ContainsFunc(otherHashWords, func(word string) bool { return strings.HasSuffix(owner, word) })
}

func keyedByHash(name string) bool {
	name = strings.ToLower(name)
	return strings.HasSuffix(name, "byhash") || strings.HasPrefix(name, "hashto")
}

func rejectedHashes(value ast.Expr) int {
	switch value := value.(type) {
	case *ast.BasicLit:
		if rejectedHash(value) {
			return 1
		}
	case *ast.CompositeLit:
		n := 0
		for _, elt := range value.Elts {
			if _, keyed := elt.(*ast.KeyValueExpr); !keyed {
				n += rejectedHashes(elt)
			}
		}
		return n
	}
	return 0
}

func rejectedHashKeys(value ast.Expr) int {
	lit, ok := value.(*ast.CompositeLit)
	if !ok {
		return 0
	}
	n := 0
	for _, elt := range lit.Elts {
		pair, keyed := elt.(*ast.KeyValueExpr)
		if !keyed {
			continue
		}
		if key, ok := pair.Key.(*ast.BasicLit); ok && rejectedHash(key) {
			n++
		}
	}
	return n
}

func rejectedHash(lit *ast.BasicLit) bool {
	if lit.Kind != token.STRING {
		return false
	}
	s, err := strconv.Unquote(lit.Value)
	if err != nil || s == "" || strings.ContainsAny(s, " \t\n") {
		return false
	}
	_, err = infohash.Parse(s)
	return err != nil
}
