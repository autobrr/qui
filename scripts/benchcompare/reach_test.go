// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

const (
	modelsCode = `package models

import "unsafe"

type Automation struct {
	ID int
}

type Torrent struct {
	Name string
}

type Level uint8

type MapKey struct {
	K int
}

type AutoSlice []Automation
type AutoMap map[MapKey]Automation
type AutoChan chan Automation
type AutoPtr *Automation
type DerivedAuto Automation
type DerivedAuto2 DerivedAuto
type RecSlice []RecSlice
type RecPtr *RecPtr

type AliasAuto = Automation

type (
	GroupA struct {
		X int
	}
	GroupB struct {
		Y int
	}
)

type Removable struct {
	R int
}

func autoSizeLink() uintptr { return unsafe.Sizeof(Automation{}) }
`
	modelsPlan9 = `//go:build plan9

package models

type Plan9Only struct {
	X int
}
`
	initUserCode = `package inituser

import "example.test/app/models"

var touchedID int

func init() {
	var a models.Automation
	touchedID = a.ID
}

func Value() int { return touchedID }
`
	extModCode = `package extmod

import "fmt"

func Box[T any](v T) any { return v }

func Format[T any](v T) string { return fmt.Sprint(v) }
`
	extModDepCode = `package dep

import (
	"unsafe"

	"example.test/app/models"
)

func Helper() uintptr { return unsafe.Sizeof(models.Automation{}) }
`
	bridgeCode = `package bridge

import (
	_ "unsafe"

	_ "example.test/app/models"
)

//go:linkname autoSize example.test/app/models.autoSizeLink
func autoSize() uintptr

func Value() uintptr { return autoSize() }
`
	appPkgCode = `package app

import (
	"fmt"
	"reflect"
	"sort"
	"unsafe"

	"example.test/app/models"
	"example.test/extmod"
)

type Wrapper struct {
	Rule  models.Automation
	Other int
}

type Holder struct {
	Unused      *models.Automation
	NamedUnused models.AutoPtr
	Count       int
}

type Runner interface {
	Run() int
}

type autoRunner struct{}

func (autoRunner) Run() int {
	var a models.Automation
	return a.ID
}

func runInterface(r Runner) int { return r.Run() }

type fmtAuto struct{}

func (fmtAuto) String() string {
	var a models.Automation
	return fmt.Sprint(a.ID)
}

type extFmtAuto struct{}

func (extFmtAuto) String() string {
	var a models.Automation
	return fmt.Sprint(a.ID)
}

func cloneSlice[T any](in []T) []T {
	out := make([]T, len(in))
	copy(out, in)
	return out
}

func sinkAny(v any) bool { return v != nil }

const autoSize = unsafe.Sizeof(models.Automation{})
const maxLevel = ^models.Level(0)

type SizeBuf [unsafe.Sizeof(models.Automation{})]byte

func SearchTorrent(t models.Torrent) int { return len(t.Name) }
func UseDirect(a models.Automation) int  { return a.ID }
func UseEmbedded(w Wrapper) int          { return w.Other }
func UseInterface() int                  { return runInterface(autoRunner{}) }
func UseGeneric() int                    { return len(cloneSlice([]models.Automation{{ID: 1}})) }
func UseAlias(a models.AliasAuto) int    { return a.ID }
func UseSizeof() uintptr                 { return unsafe.Sizeof(models.Automation{}) }
func UseConstSizeof() uintptr            { return autoSize }
func UseConstLevel() int                 { return int(maxLevel) }
func UseArrayLenSizeof(b SizeBuf) int    { return len(b) }
func UseHolderCount(h *Holder) int       { return h.Count }
func UseHolderBoxed(h *Holder) bool      { return sinkAny(h) }
func UseReflectTypeFor() string          { return reflect.TypeFor[*Holder]().String() }
func lessWithAuto(i, j int) bool {
	var a models.Automation
	return i+a.ID < j
}

func UseSortCallback() int {
	xs := []int{2, 1}
	sort.Slice(xs, lessWithAuto)
	return xs[0]
}
func UseFmtCallback() string      { return fmt.Sprint(fmtAuto{}) }
func UseNamedSlice(n int) int {
	var rec models.RecSlice
	_ = len(rec)
	return len(make(models.AutoSlice, n))
}
func UseNamedMap() int            { return len(make(models.AutoMap, 1)) }
func UseNamedChan() int           { return cap(make(models.AutoChan, 1)) }
func UseNamedPtr(p models.AutoPtr) bool {
	var rec models.RecPtr
	return p != nil && rec == nil
}
func UseDerived(d models.DerivedAuto2) uintptr { return unsafe.Sizeof(d) }
func UseExtGenericBox(h *Holder) bool { return extmod.Box(h) != nil }
func UseExtGenericFormat() string     { return extmod.Format(extFmtAuto{}) }
func UseGroupA(g models.GroupA) int   { return g.X }
func UseGroupB(g models.GroupB) int   { return g.Y }
`
	appBenchCode = `package app

import (
	"testing"

	"example.test/app/models"
)

func BenchmarkSearchTorrent(b *testing.B) {
	t := models.Torrent{Name: "abc"}
	for b.Loop() {
		_ = SearchTorrent(t)
	}
}

func BenchmarkUseDirect(b *testing.B) {
	var a models.Automation
	for b.Loop() {
		_ = UseDirect(a)
	}
}

func BenchmarkUseEmbedded(b *testing.B) {
	var w Wrapper
	for b.Loop() {
		_ = UseEmbedded(w)
	}
}

func BenchmarkUseInterface(b *testing.B) {
	for b.Loop() {
		_ = UseInterface()
	}
}

func BenchmarkUseGeneric(b *testing.B) {
	for b.Loop() {
		_ = UseGeneric()
	}
}

func BenchmarkUseAlias(b *testing.B) {
	var a models.AliasAuto
	for b.Loop() {
		_ = UseAlias(a)
	}
}

func BenchmarkUseSizeof(b *testing.B) {
	for b.Loop() {
		_ = UseSizeof()
	}
}

func BenchmarkUseConstSizeof(b *testing.B) {
	for b.Loop() {
		_ = UseConstSizeof()
	}
}

func BenchmarkUseConstLevel(b *testing.B) {
	for b.Loop() {
		_ = UseConstLevel()
	}
}

func BenchmarkUseArrayLenSizeof(b *testing.B) {
	var buf SizeBuf
	for b.Loop() {
		_ = UseArrayLenSizeof(buf)
	}
}

func BenchmarkUseHolderCount(b *testing.B) {
	h := &Holder{Count: 4}
	for b.Loop() {
		_ = UseHolderCount(h)
	}
}

func BenchmarkUseHolderBoxed(b *testing.B) {
	h := &Holder{Count: 4}
	for b.Loop() {
		_ = UseHolderBoxed(h)
	}
}

func BenchmarkUseReflectTypeFor(b *testing.B) {
	for b.Loop() {
		_ = UseReflectTypeFor()
	}
}

func BenchmarkUseSortCallback(b *testing.B) {
	for b.Loop() {
		_ = UseSortCallback()
	}
}

func BenchmarkUseFmtCallback(b *testing.B) {
	for b.Loop() {
		_ = UseFmtCallback()
	}
}

func BenchmarkUseNamedSlice(b *testing.B) {
	n := 1
	for b.Loop() {
		_ = UseNamedSlice(n)
	}
}

func BenchmarkUseNamedMap(b *testing.B) {
	for b.Loop() {
		_ = UseNamedMap()
	}
}

func BenchmarkUseNamedChan(b *testing.B) {
	for b.Loop() {
		_ = UseNamedChan()
	}
}

func BenchmarkUseNamedPtr(b *testing.B) {
	var p models.AutoPtr
	for b.Loop() {
		_ = UseNamedPtr(p)
	}
}

func BenchmarkUseDerived(b *testing.B) {
	var d models.DerivedAuto2
	for b.Loop() {
		_ = UseDerived(d)
	}
}

func BenchmarkUseExtGenericBox(b *testing.B) {
	h := &Holder{Count: 4}
	for b.Loop() {
		_ = UseExtGenericBox(h)
	}
}

func BenchmarkUseExtGenericFormat(b *testing.B) {
	for b.Loop() {
		_ = UseExtGenericFormat()
	}
}

func BenchmarkUseGroupA(b *testing.B) {
	var g models.GroupA
	for b.Loop() {
		_ = UseGroupA(g)
	}
}

func BenchmarkUseGroupB(b *testing.B) {
	var g models.GroupB
	for b.Loop() {
		_ = UseGroupB(g)
	}
}
`
	extBenchCode = `package ext_test

import (
	"testing"

	"example.test/app/models"
)

func BenchmarkExtAutomation(b *testing.B) {
	var a models.Automation
	for b.Loop() {
		_ = a.ID
	}
}

func BenchmarkExtTorrent(b *testing.B) {
	var t models.Torrent
	for b.Loop() {
		_ = len(t.Name)
	}
}
`
	initBenchCode = `package initbench

import (
	"testing"

	"example.test/app/inituser"
)

func BenchmarkUsesInitPkg(b *testing.B) {
	for b.Loop() {
		_ = inituser.Value()
	}
}
`
	bridgeBenchCode = `package bridgebench

import (
	"testing"

	"example.test/app/bridge"
)

func BenchmarkUsesBridge(b *testing.B) {
	for b.Loop() {
		_ = bridge.Value()
	}
}
`
	extDepBenchCode = `package extdepbench

import (
	"testing"

	"example.test/extmod/dep"
)

func BenchmarkUsesExtDep(b *testing.B) {
	for b.Loop() {
		_ = dep.Helper()
	}
}
`
)

func setupTypeAwareRepo(t *testing.T, extra func(r testRepo)) (testRepo, string) {
	t.Helper()
	r := newTestRepo(t)
	r.write("go.mod", "module example.test/app\n\ngo 1.26\n\nrequire example.test/extmod v0.0.0\n\nreplace example.test/extmod => ./extmod\n")
	r.write("extmod/go.mod", "module example.test/extmod\n\ngo 1.26\n\nrequire example.test/app v0.0.0\n\nreplace example.test/app => ..\n")
	r.write("extmod/extmod.go", extModCode)
	r.write("models/models.go", modelsCode)
	r.write("models/plan9.go", modelsPlan9)
	r.write("inituser/inituser.go", initUserCode)
	r.write("app/app.go", appPkgCode)
	r.write("app/app_test.go", appBenchCode)
	r.write("ext/ext_test.go", extBenchCode)
	r.write("initbench/init_test.go", initBenchCode)
	r.write(configPath, "{"+defaultLimits+"}")
	if extra != nil {
		extra(r)
	}
	return r, r.commit("start")
}

func allModelsBenches() []string {
	return []string{
		"app.BenchmarkSearchTorrent",
		"app.BenchmarkUseDirect",
		"app.BenchmarkUseEmbedded",
		"app.BenchmarkUseInterface",
		"app.BenchmarkUseGeneric",
		"app.BenchmarkUseAlias",
		"app.BenchmarkUseSizeof",
		"app.BenchmarkUseConstSizeof",
		"app.BenchmarkUseConstLevel",
		"app.BenchmarkUseArrayLenSizeof",
		"app.BenchmarkUseHolderCount",
		"app.BenchmarkUseHolderBoxed",
		"app.BenchmarkUseReflectTypeFor",
		"app.BenchmarkUseSortCallback",
		"app.BenchmarkUseFmtCallback",
		"app.BenchmarkUseNamedSlice",
		"app.BenchmarkUseNamedMap",
		"app.BenchmarkUseNamedChan",
		"app.BenchmarkUseNamedPtr",
		"app.BenchmarkUseDerived",
		"app.BenchmarkUseExtGenericBox",
		"app.BenchmarkUseExtGenericFormat",
		"app.BenchmarkUseGroupA",
		"app.BenchmarkUseGroupB",
		"ext.BenchmarkExtAutomation",
		"ext.BenchmarkExtTorrent",
		"initbench.BenchmarkUsesInitPkg",
	}
}

func TestTypeAwareSelection(t *testing.T) {
	replaceModels := func(before, after string) func(r testRepo) {
		return func(r testRepo) {
			r.write("models/models.go", strings.Replace(modelsCode, before, after, 1))
		}
	}
	autoUsers := []string{
		"app.BenchmarkUseDirect",
		"app.BenchmarkUseEmbedded",
		"app.BenchmarkUseInterface",
		"app.BenchmarkUseGeneric",
		"app.BenchmarkUseAlias",
		"app.BenchmarkUseSizeof",
		"app.BenchmarkUseConstSizeof",
		"app.BenchmarkUseArrayLenSizeof",
		"app.BenchmarkUseHolderBoxed",
		"app.BenchmarkUseReflectTypeFor",
		"app.BenchmarkUseSortCallback",
		"app.BenchmarkUseFmtCallback",
		"app.BenchmarkUseNamedSlice",
		"app.BenchmarkUseNamedMap",
		"app.BenchmarkUseNamedChan",
		"app.BenchmarkUseNamedPtr",
		"app.BenchmarkUseDerived",
		"app.BenchmarkUseExtGenericBox",
		"app.BenchmarkUseExtGenericFormat",
		"ext.BenchmarkExtAutomation",
		"initbench.BenchmarkUsesInitPkg",
	}
	tests := []struct {
		name      string
		setup     func(r testRepo)
		change    func(r testRepo)
		touched   []string
		uncovered []string
	}{
		{
			name:    "shared struct change selects direct, layout, interface, generic, alias, sizeof, boxed, reflect, callback, init, and external-test users only",
			change:  replaceModels("ID int\n}", "ID int\n\tExtra string\n}"),
			touched: autoUsers,
		},
		{
			name: "benchmarks depending on linkname bridges or external helpers importing module code fall back conservatively without widening unrelated benchmarks",
			setup: func(r testRepo) {
				r.write("bridge/bridge.go", bridgeCode)
				r.write("bridgebench/bridge_test.go", bridgeBenchCode)
				r.write("extmod/dep/dep.go", extModDepCode)
				r.write("extdepbench/extdep_test.go", extDepBenchCode)
			},
			change:  replaceModels("ID int\n}", "ID int\n\tExtra string\n}"),
			touched: append(append([]string{}, autoUsers...), "bridgebench.BenchmarkUsesBridge", "extdepbench.BenchmarkUsesExtDep"),
		},
		{
			name:    "changing a named map key type selects benchmarks allocating the named map",
			change:  replaceModels("K int\n}", "K int\n\tExtra string\n}"),
			touched: []string{"app.BenchmarkUseNamedMap"},
		},
		{
			name:    "changing a type referenced only by a package-level constant selects benchmarks using that constant",
			change:  replaceModels("type Level uint8", "type Level uint16"),
			touched: []string{"app.BenchmarkUseConstLevel"},
		},
		{
			name:    "changing one type inside a grouped type block selects only users of that type",
			change:  replaceModels("X int\n\t}", "X int\n\t\tExtra string\n\t}"),
			touched: []string{"app.BenchmarkUseGroupA"},
		},
		{
			name:      "adding an unused named type selects no benchmarks and reports it uncovered",
			change:    replaceModels("type Removable struct {", "type Unused struct{ Z int }\n\ntype Removable struct {"),
			touched:   nil,
			uncovered: []string{"models: Unused"},
		},
		{
			name:    "adding a blank type falls back to package-wide",
			change:  replaceModels("type Removable struct {", "type _ struct{ Z int }\n\ntype Removable struct {"),
			touched: allModelsBenches(),
		},
		{
			name:    "removing a named type falls back conservatively to package-wide",
			change:  replaceModels("\ntype Removable struct {\n\tR int\n}\n", "\n"),
			touched: allModelsBenches(),
		},
		{
			name:    "changing a symbol excluded by build tags falls back conservatively to package-wide",
			change:  func(r testRepo) { r.write("models/plan9.go", strings.Replace(modelsPlan9, "X int", "X int64", 1)) },
			touched: allModelsBenches(),
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			r, before := setupTypeAwareRepo(t, tt.setup)
			tt.change(r)

			got := selected(t, r, before)
			touched := make([]string, 0, len(got.touched))
			for _, one := range got.touched {
				touched = append(touched, one.String())
			}
			assert.ElementsMatch(t, tt.touched, touched)
			assert.ElementsMatch(t, tt.uncovered, got.uncovered)
		})
	}
}
