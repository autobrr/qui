// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	"bytes"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"

	"github.com/go-chi/chi/v5"
	"gopkg.in/yaml.v3"

	"github.com/autobrr/qui/internal/api/shape"
)

const RegionMarker = "    # The shapes below are generated from the Go types of the handlers. Edit the Go types, not this region."

type Operation struct {
	Method    string
	Route     string
	Statement shape.Statement
}

func (o Operation) Key() string {
	return o.Method + " " + o.Route
}

type KnownDifference struct {
	Shape string
	What  []string
}

type Description struct {
	written   []byte
	region    []byte
	doc       document
	writtenOf map[string]*tree
}

type document struct {
	Paths      map[string]map[string]yaml.Node `yaml:"paths"`
	Components struct {
		Parameters map[string]struct {
			Name string `yaml:"name"`
			In   string `yaml:"in"`
		} `yaml:"parameters"`
		Schemas map[string]*tree `yaml:"schemas"`
	} `yaml:"components"`
}

func ReadDescription(file []byte) (*Description, error) {
	written, region, found := bytes.Cut(file, []byte(RegionMarker+"\n"))
	if !found {
		return nil, fmt.Errorf("the API description has no line %q", RegionMarker)
	}
	d := &Description{written: written, region: region}
	if err := yaml.Unmarshal(file, &d.doc); err != nil {
		return nil, err
	}
	var hand document
	if err := yaml.Unmarshal(written, &hand); err != nil {
		return nil, err
	}
	d.writtenOf = hand.Components.Schemas
	return d, nil
}

func (d *Description) WithRegion(region []byte) []byte {
	return slices.Concat(d.written, []byte(RegionMarker+"\n"), region)
}

func (d *Description) Region() []byte {
	return d.region
}

func Region(set *Set, held []KnownDifference) ([]byte, error) {
	out := &yaml.Node{Kind: yaml.MappingNode}
	for _, name := range slices.Sorted(maps.Keys(set.shapes)) {
		if slices.ContainsFunc(held, func(k KnownDifference) bool { return k.Shape == name }) {
			continue
		}
		out.Content = append(out.Content, text(name), set.shapes[name].Node())
	}
	var buf bytes.Buffer
	for i := 0; i < len(out.Content); i += 2 {
		one := &yaml.Node{Kind: yaml.MappingNode, Content: out.Content[i : i+2]}
		var doc bytes.Buffer
		enc := yaml.NewEncoder(&doc)
		enc.SetIndent(2)
		if err := enc.Encode(one); err != nil {
			return nil, err
		}
		if err := enc.Close(); err != nil {
			return nil, err
		}
		if i > 0 {
			buf.WriteByte('\n')
		}
		for line := range strings.Lines(doc.String()) {
			buf.WriteString("    " + line)
		}
	}
	return buf.Bytes(), nil
}

func Derive(ops []Operation, tables Tables) *Set {
	set := NewSet(tables)
	for _, op := range ops {
		if op.Statement.Body != nil {
			set.Of(op.Statement.Body)
		}
		if op.Statement.Answer != nil {
			set.Of(op.Statement.Answer)
		}
	}
	return set
}

func (d *Description) CheckShapes(set *Set, known []KnownDifference) []string {
	var problems []string
	if err := set.Err(); err != nil {
		problems = append(problems, err.Error())
	}
	rows := map[string]KnownDifference{}
	for _, row := range known {
		rows[row.Shape] = row
	}
	for _, name := range slices.Sorted(maps.Keys(set.shapes)) {
		written, hand := d.writtenOf[name]
		row, listed := rows[name]
		if !hand {
			if listed {
				problems = append(problems, name+" has a row in the list of known differences, but the API description writes no shape of that name by hand")
			}
			continue
		}
		diff := differences(set.shapes[name].plain(), written)
		switch {
		case len(diff) == 0 && listed:
			problems = append(problems, name+" no longer differs from its Go shape: delete its row from the list of known differences and its hand-written shape")
		case len(diff) == 0:
			problems = append(problems, name+" equals its Go shape: delete the hand-written shape, so that the generator writes it")
		case !listed:
			problems = append(problems, fmt.Sprintf("%s differs from its Go shape and has no row in the list of known differences:\n  %s", name, strings.Join(diff, "\n  ")))
		case !slices.Equal(diff, row.What):
			problems = append(problems, fmt.Sprintf("%s differs from its Go shape in other ways than its row says:\n  %s", name, strings.Join(diff, "\n  ")))
		}
	}
	for _, row := range known {
		if _, ok := set.shapes[row.Shape]; !ok && !strings.Contains(row.Shape, " ") {
			problems = append(problems, fmt.Sprintf("the list of known differences has a row for %s, which no stated Operation uses", row.Shape))
		}
	}
	return problems
}

func Routed(router chi.Routes) ([]Operation, error) {
	var ops []Operation
	err := chi.Walk(router, func(method, path string, handler http.Handler, _ ...func(http.Handler) http.Handler) error {
		if !strings.HasPrefix(path, "/api/") || !isComparable(method) {
			return nil
		}
		statement, _ := shape.StatementOf(handler)
		ops = append(ops, Operation{Method: method, Route: strings.TrimSuffix(path, "/"), Statement: statement})
		return nil
	})
	return ops, err
}

func isComparable(method string) bool {
	switch method {
	case http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	}
	return false
}
