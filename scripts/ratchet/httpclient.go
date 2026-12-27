// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"go/ast"
	"go/parser"
	"go/token"
	"slices"
	"strings"
)

const (
	httpClientLinter = "httpclient"
	httpClientOwner  = "pkg/httphelpers/client.go"
)

var defaultClientNames = []string{"DefaultClient", "Get", "Head", "Post", "PostForm"}

func httpClientCounts() (map[string]int, error) {
	got := map[string]int{}
	err := eachTrackedGoFile(func(path string, src []byte) error {
		if path == httpClientOwner || strings.HasSuffix(path, "_test.go") || strings.HasPrefix(path, "internal/testutil/") {
			return nil
		}
		n, err := countHTTPClients(path, src)
		if n > 0 {
			got[path] = n
		}
		return err
	})
	return got, err
}

func countHTTPClients(path string, src []byte) (int, error) {
	f, err := parser.ParseFile(token.NewFileSet(), path, src, parser.SkipObjectResolution)
	if err != nil {
		return 0, err
	}
	httpPkg := importName(f, "net/http")
	if httpPkg == "" {
		return 0, nil
	}
	isClient := func(e ast.Expr) bool { return isSelector(e, httpPkg, "Client") }
	n := 0
	ast.Inspect(f, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.CompositeLit:
			if isClient(node.Type) {
				n++
			}
		case *ast.CallExpr:
			if isIdent(node.Fun, "new") && len(node.Args) == 1 && isClient(node.Args[0]) {
				n++
			}
		case *ast.ValueSpec:
			if len(node.Values) == 0 && isClient(node.Type) {
				n++
			}
		case *ast.SelectorExpr:
			if isIdent(node.X, httpPkg) && slices.Contains(defaultClientNames, node.Sel.Name) {
				n++
			}
		}
		return true
	})
	return n, nil
}
