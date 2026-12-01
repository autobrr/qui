// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"bytes"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

const crossseedImportPath = "github.com/autobrr/qui/internal/services/crossseed"

func TestEveryServiceComesFromNewService(t *testing.T) {
	root, err := filepath.Abs(filepath.Join("..", "..", ".."))
	require.NoError(t, err)
	require.FileExists(t, filepath.Join(root, "go.mod"))
	pkgDir, err := filepath.Abs(".")
	require.NoError(t, err)

	var literals []string
	fset := token.NewFileSet()
	err = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			if path != root && skipsServiceLiteralWalk(entry.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") {
			return nil
		}
		src, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if !bytes.Contains(src, []byte("Service{")) {
			return nil
		}
		file, err := parser.ParseFile(fset, path, src, parser.SkipObjectResolution)
		if err != nil {
			return err
		}
		names := serviceTypeNames(file, filepath.Dir(path) == pkgDir)
		if !names.local && len(names.imported) == 0 {
			return nil
		}
		for _, decl := range file.Decls {
			if fn, ok := decl.(*ast.FuncDecl); ok && fn.Recv == nil && fn.Name.Name == "NewService" && filepath.Dir(path) == pkgDir {
				continue
			}
			ast.Inspect(decl, func(node ast.Node) bool {
				lit, ok := node.(*ast.CompositeLit)
				if ok && names.match(lit.Type) {
					rel, _ := filepath.Rel(root, path)
					literals = append(literals, rel+":"+strconv.Itoa(fset.Position(lit.Pos()).Line))
				}
				return true
			})
		}
		return nil
	})
	require.NoError(t, err)
	require.Empty(t, literals, "build the cross-seed Service with NewService (or testService in the package tests)")
}

func skipsServiceLiteralWalk(name string) bool {
	return strings.HasPrefix(name, ".") || name == "web" || name == "node_modules" || name == "documentation"
}

type serviceTypeNameSet struct {
	local    bool
	imported []string
}

func (n serviceTypeNameSet) match(expr ast.Expr) bool {
	switch expr := expr.(type) {
	case *ast.Ident:
		return n.local && expr.Name == "Service"
	case *ast.SelectorExpr:
		pkg, ok := expr.X.(*ast.Ident)
		return ok && expr.Sel.Name == "Service" && slices.Contains(n.imported, pkg.Name)
	}
	return false
}

func serviceTypeNames(file *ast.File, inPackage bool) serviceTypeNameSet {
	names := serviceTypeNameSet{local: inPackage && file.Name.Name == "crossseed"}
	for _, spec := range file.Imports {
		path, err := strconv.Unquote(spec.Path.Value)
		if err != nil || path != crossseedImportPath {
			continue
		}
		name := "crossseed"
		if spec.Name != nil {
			name = spec.Name.Name
		}
		names.imported = append(names.imported, name)
	}
	return names
}
