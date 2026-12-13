// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"context"
	"go/ast"
	"go/token"
	"go/types"
	"strings"

	"golang.org/x/tools/go/callgraph/rta"
	"golang.org/x/tools/go/packages"
	"golang.org/x/tools/go/ssa"
	"golang.org/x/tools/go/ssa/ssautil"
)

type symbolKey struct {
	pkg  string
	name string
}

type benchReach struct {
	certain bool
	used    map[symbolKey]bool
}

type reachability struct {
	benches map[bench]benchReach
	wide    map[symbolKey]bool
}

func (r reachability) touches(one bench, sym symbolKey) bool {
	if r.wide[sym] {
		return true
	}
	br, ok := r.benches[one]
	if !ok || !br.certain {
		return true
	}
	return br.used[sym]
}

type constDecl struct {
	pkg  *packages.Package
	decl *ast.GenDecl
}

type arrayLenExpr struct {
	pkg  *packages.Package
	expr ast.Expr
}

type reachAnalyzer struct {
	module     string
	prog       *ssa.Program
	byTypes    map[*types.Package]*packages.Package
	byPath     map[string][]*packages.Package
	hasErrors  map[*packages.Package]bool
	uncertain  map[*packages.Package]bool
	forTest    map[string][]*packages.Package
	constDecls map[*types.Const]constDecl
	typeLens   map[*types.TypeName][]arrayLenExpr
	typeSource map[*types.TypeName]types.Type
}

func analyzeReach(ctx context.Context, rootDir, module string, benches []bench, symbols []symbolKey) reachability {
	res := reachability{
		benches: make(map[bench]benchReach, len(benches)),
		wide:    map[symbolKey]bool{},
	}
	if len(benches) == 0 || len(symbols) == 0 {
		return res
	}
	benchDirs := map[string]bool{}
	for _, one := range benches {
		benchDirs[one.dir] = true
	}
	dirs := sortedKeys(benchDirs)
	patterns := make([]string, 0, len(dirs))
	for _, dir := range dirs {
		if dir == "." {
			patterns = append(patterns, ".")
		} else {
			patterns = append(patterns, "./"+dir)
		}
	}
	cfg := &packages.Config{
		Context: ctx,
		Dir:     rootDir,
		Mode:    packages.LoadAllSyntax | packages.NeedForTest,
		Tests:   true,
	}
	loaded, err := packages.Load(cfg, patterns...)
	if err != nil || ctx.Err() != nil {
		return res
	}
	a := newReachAnalyzer(module, benchDirs, loaded)
	if a == nil {
		return res
	}
	for _, sym := range symbols {
		if !a.symbolAnalyzable(sym) {
			res.wide[sym] = true
		}
	}
	for _, one := range benches {
		if ctx.Err() != nil {
			return res
		}
		res.benches[one] = a.analyzeBench(one)
	}
	return res
}

func newReachAnalyzer(module string, benchDirs map[string]bool, loaded []*packages.Package) *reachAnalyzer {
	a := &reachAnalyzer{
		module:     module,
		byTypes:    map[*types.Package]*packages.Package{},
		byPath:     map[string][]*packages.Package{},
		hasErrors:  map[*packages.Package]bool{},
		uncertain:  map[*packages.Package]bool{},
		forTest:    map[string][]*packages.Package{},
		constDecls: map[*types.Const]constDecl{},
		typeLens:   map[*types.TypeName][]arrayLenExpr{},
		typeSource: map[*types.TypeName]types.Type{},
	}
	var roots []*packages.Package
	for _, p := range loaded {
		if isTestMain(p) {
			continue
		}
		if p.ForTest != "" && !benchDirs[pkgFolder(module, p.ForTest)] {
			continue
		}
		roots = append(roots, p)
	}
	var good []*packages.Package
	usesModule := map[*packages.Package]bool{}
	packages.Visit(roots, nil, func(p *packages.Package) {
		if a.visitPackage(p, usesModule) {
			good = append(good, p)
		}
	})
	if len(good) == 0 {
		return nil
	}
	for _, p := range good {
		a.indexDecls(p)
	}
	prog, _ := ssautil.Packages(good, ssa.InstantiateGenerics)
	prog.Build()
	a.prog = prog
	return a
}

func (a *reachAnalyzer) visitPackage(p *packages.Package, usesModule map[*packages.Package]bool) bool {
	bad := len(p.Errors) > 0 || len(p.TypeErrors) > 0
	inMod := p.ForTest != "" || inModule(a.module, p.PkgPath)
	modDep := inMod
	uncertain := inMod && hasLinkname(p)
	for _, imp := range p.Imports {
		bad = bad || a.hasErrors[imp]
		modDep = modDep || usesModule[imp]
		uncertain = uncertain || a.uncertain[imp]
	}
	if !inMod && modDep {
		uncertain = true
	}
	usesModule[p] = modDep
	a.hasErrors[p] = bad
	a.uncertain[p] = uncertain
	if p.Types != nil {
		a.byTypes[p.Types] = p
	}
	a.byPath[p.PkgPath] = append(a.byPath[p.PkgPath], p)
	if p.ForTest != "" {
		dir := pkgFolder(a.module, p.ForTest)
		a.forTest[dir] = append(a.forTest[dir], p)
	}
	return !bad && p.Types != nil && inMod
}

func inModule(module, pkgPath string) bool {
	return pkgPath == module || strings.HasPrefix(pkgPath, module+"/")
}

func (a *reachAnalyzer) indexDecls(p *packages.Package) {
	if p.TypesInfo == nil {
		return
	}
	for _, f := range p.Syntax {
		for _, d := range f.Decls {
			gd, ok := d.(*ast.GenDecl)
			if !ok {
				continue
			}
			switch gd.Tok {
			case token.CONST:
				a.indexConstDecl(p, gd)
			case token.TYPE:
				a.indexTypeDecl(p, gd)
			default:
			}
		}
	}
}

func (a *reachAnalyzer) indexConstDecl(p *packages.Package, gd *ast.GenDecl) {
	for _, spec := range gd.Specs {
		vs, ok := spec.(*ast.ValueSpec)
		if !ok {
			continue
		}
		for _, id := range vs.Names {
			if k, ok := p.TypesInfo.Defs[id].(*types.Const); ok {
				a.constDecls[k] = constDecl{pkg: p, decl: gd}
			}
		}
	}
}

func (a *reachAnalyzer) indexTypeDecl(p *packages.Package, gd *ast.GenDecl) {
	for _, spec := range gd.Specs {
		ts, ok := spec.(*ast.TypeSpec)
		if !ok {
			continue
		}
		tn, ok := p.TypesInfo.Defs[ts.Name].(*types.TypeName)
		if !ok {
			continue
		}
		if !ts.Assign.IsValid() {
			switch rhs := p.TypesInfo.TypeOf(ts.Type).(type) {
			case *types.Named, *types.Alias:
				a.typeSource[tn] = rhs
			}
		}
		ast.Inspect(ts.Type, func(n ast.Node) bool {
			if at, ok := n.(*ast.ArrayType); ok && at.Len != nil {
				a.typeLens[tn] = append(a.typeLens[tn], arrayLenExpr{pkg: p, expr: at.Len})
			}
			return true
		})
	}
}

func isTestMain(p *packages.Package) bool {
	return p.Name == "main" && strings.HasSuffix(p.ID, ".test")
}

func pkgFolder(module, pkgPath string) string {
	if pkgPath == module {
		return "."
	}
	return strings.TrimPrefix(pkgPath, module+"/")
}

func (a *reachAnalyzer) symbolAnalyzable(sym symbolKey) bool {
	pkgs := a.byPath[sym.pkg]
	if len(pkgs) == 0 {
		return false
	}
	for _, p := range pkgs {
		if a.hasErrors[p] || p.Types == nil {
			return false
		}
		obj := p.Types.Scope().Lookup(sym.name)
		if _, ok := obj.(*types.TypeName); !ok {
			return false
		}
	}
	return true
}

func hasLinkname(p *packages.Package) bool {
	for _, f := range p.Syntax {
		for _, cg := range f.Comments {
			for _, c := range cg.List {
				if strings.HasPrefix(c.Text, "//go:linkname") {
					return true
				}
			}
		}
	}
	return false
}

func (a *reachAnalyzer) initialRoots(one bench) ([]*ssa.Function, bool) {
	testPkgs := a.forTest[one.dir]
	if len(testPkgs) == 0 {
		return nil, false
	}
	var benchFn *ssa.Function
	var roots []*ssa.Function
	for _, p := range testPkgs {
		if a.hasErrors[p] || a.uncertain[p] || p.Types == nil {
			return nil, false
		}
		ssaPkg := a.prog.Package(p.Types)
		if ssaPkg == nil {
			return nil, false
		}
		if fn := ssaPkg.Func(one.name); fn != nil {
			if benchFn != nil {
				return nil, false
			}
			benchFn = fn
		}
		if initFn := ssaPkg.Func("init"); initFn != nil {
			roots = append(roots, initFn)
		}
		if tm := ssaPkg.Func("TestMain"); tm != nil {
			roots = append(roots, tm)
		}
	}
	if benchFn == nil {
		return nil, false
	}
	return append(roots, benchFn), true
}

func (a *reachAnalyzer) analyzeBench(one bench) benchReach {
	roots, ok := a.initialRoots(one)
	if !ok {
		return benchReach{}
	}
	rootSet := make(map[*ssa.Function]bool, len(roots))
	for _, fn := range roots {
		rootSet[fn] = true
	}
	seenExt := map[*ssa.Function]bool{}
	seenTypes := map[types.Type]bool{}
	var res *rta.Result
	for {
		res = rta.Analyze(roots, false)
		added := false
		for fn := range res.Reachable {
			if len(fn.Blocks) != 0 || len(fn.TypeArgs()) == 0 || seenExt[fn] {
				continue
			}
			seenExt[fn] = true
			for _, ta := range fn.TypeArgs() {
				if a.addExportedMethods(ta, seenTypes, rootSet, &roots) {
					added = true
				}
			}
		}
		if !added {
			break
		}
	}
	collector := newSymbolCollector(a)
	for fn := range res.Reachable {
		collector.visitFunc(fn)
	}
	for _, t := range res.RuntimeTypes.Keys() {
		collector.walkDeep(t)
	}
	return benchReach{certain: true, used: collector.used}
}

func (a *reachAnalyzer) addExportedMethods(t types.Type, seen map[types.Type]bool, rootSet map[*ssa.Function]bool, roots *[]*ssa.Function) bool {
	added := false
	c := newSymbolCollector(a)
	c.walkDeep(t)
	for cur := range c.seenDeep {
		if seen[cur] || types.IsInterface(cur) {
			continue
		}
		seen[cur] = true
		for _, mset := range []*types.MethodSet{a.prog.MethodSets.MethodSet(cur), a.prog.MethodSets.MethodSet(types.NewPointer(cur))} {
			for sel := range mset.Methods() {
				obj := sel.Obj()
				if !obj.Exported() {
					continue
				}
				if sig, ok := obj.Type().(*types.Signature); ok && sig.TypeParams() != nil {
					continue
				}
				fn := a.prog.MethodValue(sel)
				if fn != nil && len(fn.Blocks) > 0 && !rootSet[fn] {
					rootSet[fn] = true
					*roots = append(*roots, fn)
					added = true
				}
			}
		}
	}
	return added
}

type symbolCollector struct {
	a           *reachAnalyzer
	used        map[symbolKey]bool
	seenLayout  map[types.Type]bool
	seenShallow map[types.Type]bool
	seenDeep    map[types.Type]bool
	seenConst   map[*ast.GenDecl]bool
	seenTypeLen map[*types.TypeName]bool
}

func newSymbolCollector(a *reachAnalyzer) *symbolCollector {
	return &symbolCollector{
		a:           a,
		used:        map[symbolKey]bool{},
		seenLayout:  map[types.Type]bool{},
		seenShallow: map[types.Type]bool{},
		seenDeep:    map[types.Type]bool{},
		seenConst:   map[*ast.GenDecl]bool{},
		seenTypeLen: map[*types.TypeName]bool{},
	}
}

func (c *symbolCollector) recordTypeName(obj *types.TypeName) {
	if obj == nil || obj.Pkg() == nil {
		return
	}
	c.used[symbolKey{pkg: obj.Pkg().Path(), name: obj.Name()}] = true
	if !c.seenTypeLen[obj] {
		c.seenTypeLen[obj] = true
		for _, al := range c.a.typeLens[obj] {
			c.walkAST(al.pkg, al.expr)
		}
	}
}

func (c *symbolCollector) visitConst(k *types.Const) {
	if k == nil {
		return
	}
	c.walkShallow(k.Type())
	if cd, ok := c.a.constDecls[k]; ok && !c.seenConst[cd.decl] {
		c.seenConst[cd.decl] = true
		c.walkAST(cd.pkg, cd.decl)
	}
}

func (c *symbolCollector) visitFunc(fn *ssa.Function) {
	if fn == nil {
		return
	}
	c.walkShallow(fn.Signature)
	for _, ta := range fn.TypeArgs() {
		if len(fn.Blocks) == 0 {
			c.walkDeep(ta)
		} else {
			c.walkShallow(ta)
		}
	}
	var rands []*ssa.Value
	for _, blk := range fn.Blocks {
		for _, instr := range blk.Instrs {
			if val, ok := instr.(ssa.Value); ok {
				c.walkShallow(val.Type())
			}
			for _, op := range instr.Operands(rands[:0]) {
				if op == nil || *op == nil {
					continue
				}
				c.walkShallow((*op).Type())
			}
		}
	}
	pkg := c.funcPackage(fn)
	if pkg == nil {
		return
	}
	if syn := fn.Syntax(); syn != nil {
		c.walkAST(pkg, syn)
		return
	}
	if fn.Name() == "init" {
		c.walkPackageVars(pkg)
	}
}

func (c *symbolCollector) walkPackageVars(pkg *packages.Package) {
	if !inModule(c.a.module, pkg.PkgPath) {
		return
	}
	for _, f := range pkg.Syntax {
		for _, d := range f.Decls {
			if gd, ok := d.(*ast.GenDecl); ok && gd.Tok == token.VAR {
				c.walkAST(pkg, gd)
			}
		}
	}
}

func (c *symbolCollector) funcPackage(fn *ssa.Function) *packages.Package {
	if fn.Pkg != nil && fn.Pkg.Pkg != nil {
		return c.a.byTypes[fn.Pkg.Pkg]
	}
	if origin := fn.Origin(); origin != nil && origin.Pkg != nil && origin.Pkg.Pkg != nil {
		return c.a.byTypes[origin.Pkg.Pkg]
	}
	return nil
}

func (c *symbolCollector) walkAST(pkg *packages.Package, node ast.Node) {
	if pkg == nil || pkg.TypesInfo == nil || node == nil {
		return
	}
	ast.Inspect(node, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.Ident:
			switch obj := pkg.TypesInfo.Uses[n].(type) {
			case *types.TypeName:
				c.recordTypeName(obj)
				c.walkLayout(obj.Type())
			case *types.Const:
				c.visitConst(obj)
			}
			if tn, ok := pkg.TypesInfo.Defs[n].(*types.TypeName); ok {
				c.recordTypeName(tn)
				c.walkLayout(tn.Type())
			}
		case ast.Expr:
			if tv, ok := pkg.TypesInfo.Types[n]; ok && tv.Type != nil {
				c.walkShallow(tv.Type)
			}
		}
		return true
	})
}

func (c *symbolCollector) walkLayout(t types.Type) {
	if t == nil || c.seenLayout[t] {
		return
	}
	c.seenLayout[t] = true
	switch t := t.(type) {
	case *types.Alias:
		c.recordTypeName(t.Obj())
		c.walkLayout(types.Unalias(t))
	case *types.Named:
		c.recordTypeName(t.Obj())
		if src := c.a.typeSource[t.Obj()]; src != nil {
			c.walkLayout(src)
		}
		c.walkLayout(t.Underlying())
	case *types.Array:
		c.walkLayout(t.Elem())
	case *types.Struct:
		for field := range t.Fields() {
			c.walkLayout(field.Type())
		}
	}
}

func (c *symbolCollector) walkShallow(t types.Type) {
	if t == nil || c.seenShallow[t] {
		return
	}
	c.seenShallow[t] = true
	switch t := t.(type) {
	case *types.Alias:
		c.recordTypeName(t.Obj())
		c.walkShallow(types.Unalias(t))
	case *types.Named:
		c.recordTypeName(t.Obj())
		for ta := range t.TypeArgs().Types() {
			c.walkShallow(ta)
		}
		if src := c.a.typeSource[t.Obj()]; src != nil {
			c.walkShallow(src)
		}
		c.walkShallow(t.Underlying())
	case *types.Pointer:
		c.walkShallow(t.Elem())
	case *types.Slice:
		c.walkShallow(t.Elem())
	case *types.Array:
		c.walkShallow(t.Elem())
	case *types.Map:
		c.walkShallow(t.Key())
		c.walkShallow(t.Elem())
	case *types.Chan:
		c.walkShallow(t.Elem())
	case *types.Struct:
		for field := range t.Fields() {
			c.walkLayout(field.Type())
		}
	case *types.Signature:
		c.walkTuple(t.Params(), c.walkShallow)
		c.walkTuple(t.Results(), c.walkShallow)
		if recv := t.Recv(); recv != nil {
			c.walkShallow(recv.Type())
		}
	case *types.Tuple:
		c.walkTuple(t, c.walkShallow)
	case *types.Interface:
		for etyp := range t.EmbeddedTypes() {
			c.walkShallow(etyp)
		}
		for method := range t.ExplicitMethods() {
			c.walkShallow(method.Type())
		}
	case *types.Union:
		for term := range t.Terms() {
			c.walkShallow(term.Type())
		}
	}
}

func (c *symbolCollector) walkDeep(t types.Type) {
	if t == nil || c.seenDeep[t] {
		return
	}
	c.seenDeep[t] = true
	switch t := t.(type) {
	case *types.Alias:
		c.recordTypeName(t.Obj())
		c.walkDeep(types.Unalias(t))
	case *types.Named:
		c.recordTypeName(t.Obj())
		for ta := range t.TypeArgs().Types() {
			c.walkDeep(ta)
		}
		if src := c.a.typeSource[t.Obj()]; src != nil {
			c.walkDeep(src)
		}
		c.walkDeep(t.Underlying())
	case *types.Pointer:
		c.walkDeep(t.Elem())
	case *types.Slice:
		c.walkDeep(t.Elem())
	case *types.Array:
		c.walkDeep(t.Elem())
	case *types.Map:
		c.walkDeep(t.Key())
		c.walkDeep(t.Elem())
	case *types.Chan:
		c.walkDeep(t.Elem())
	case *types.Struct:
		for field := range t.Fields() {
			c.walkDeep(field.Type())
		}
	case *types.Signature:
		c.walkTuple(t.Params(), c.walkDeep)
		c.walkTuple(t.Results(), c.walkDeep)
		if recv := t.Recv(); recv != nil {
			c.walkDeep(recv.Type())
		}
	case *types.Tuple:
		c.walkTuple(t, c.walkDeep)
	case *types.Interface:
		for etyp := range t.EmbeddedTypes() {
			c.walkDeep(etyp)
		}
		for method := range t.ExplicitMethods() {
			c.walkDeep(method.Type())
		}
	case *types.Union:
		for term := range t.Terms() {
			c.walkDeep(term.Type())
		}
	}
}

func (c *symbolCollector) walkTuple(tuple *types.Tuple, walk func(types.Type)) {
	if tuple == nil {
		return
	}
	for v := range tuple.Variables() {
		walk(v.Type())
	}
}
