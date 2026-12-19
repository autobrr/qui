// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strconv"
	"strings"
)

const modulePath = "github.com/autobrr/qui/"

var errNoSource = errors.New("the source of the shape module is not on disk")

func repoRoot() (string, error) {
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		return "", errNoSource
	}
	return filepath.Join(filepath.Dir(file), "..", "..", "..", ".."), nil
}

func closedSetValues(t reflect.Type) ([]string, error) {
	root, err := repoRoot()
	if err != nil {
		return nil, err
	}
	external := strings.HasSuffix(t.PkgPath(), "_test")
	rel, ok := strings.CutPrefix(strings.TrimSuffix(t.PkgPath(), "_test"), modulePath)
	if !ok {
		return nil, fmt.Errorf("%s: a closed set is a type of qui", t)
	}
	dir := filepath.Join(root, filepath.FromSlash(rel))
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var values []string
	fset := token.NewFileSet()
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".go" || strings.HasSuffix(entry.Name(), "_test.go") != external {
			continue
		}
		file, err := parser.ParseFile(fset, filepath.Join(dir, entry.Name()), nil, parser.SkipObjectResolution)
		if err != nil {
			return nil, err
		}
		found, err := typedConstants(file, t.Name())
		if err != nil {
			return nil, err
		}
		values = append(values, found...)
	}
	if len(values) == 0 {
		return nil, fmt.Errorf("%s: no exported constant of the type", t)
	}
	return values, nil
}

func typedConstants(file *ast.File, typeName string) ([]string, error) {
	var values []string
	for _, decl := range file.Decls {
		block, ok := decl.(*ast.GenDecl)
		if !ok || block.Tok != token.CONST {
			continue
		}
		for _, s := range block.Specs {
			spec, ok := s.(*ast.ValueSpec)
			if !ok {
				continue
			}
			if ident, ok := spec.Type.(*ast.Ident); !ok || ident.Name != typeName {
				continue
			}
			found, err := specValues(spec, typeName)
			if err != nil {
				return nil, err
			}
			values = append(values, found...)
		}
	}
	return values, nil
}

func specValues(spec *ast.ValueSpec, typeName string) ([]string, error) {
	var values []string
	for i, name := range spec.Names {
		if !name.IsExported() {
			continue
		}
		var lit *ast.BasicLit
		if i < len(spec.Values) {
			lit, _ = spec.Values[i].(*ast.BasicLit)
		}
		if lit == nil || lit.Kind != token.STRING {
			return nil, fmt.Errorf("%s of type %s has a value that is not a string literal", name.Name, typeName)
		}
		value, err := strconv.Unquote(lit.Value)
		if err != nil {
			return nil, err
		}
		values = append(values, value)
	}
	return values, nil
}
