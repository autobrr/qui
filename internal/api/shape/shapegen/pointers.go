// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

var pathParam = regexp.MustCompile(`\{([^}]+)\}`)

type media struct {
	Content map[string]struct {
		Schema *tree `yaml:"schema"`
	} `yaml:"content"`
}

type pathEntry struct {
	Parameters  []parameter      `yaml:"parameters"`
	RequestBody *media           `yaml:"requestBody"`
	Responses   map[string]media `yaml:"responses"`
}

type parameter struct {
	Ref  string `yaml:"$ref"`
	Name string `yaml:"name"`
	In   string `yaml:"in"`
}

type pointerCheck struct {
	set      *Set
	op       Operation
	rows     map[string]KnownDifference
	used     map[string]bool
	problems []string
}

func (d *Description) CheckPointers(set *Set, ops []Operation, known []KnownDifference) []string {
	rows := map[string]KnownDifference{}
	for _, row := range known {
		if strings.Contains(row.Shape, " ") {
			rows[row.Shape] = row
		}
	}
	used := map[string]bool{}
	var problems []string
	for _, op := range ops {
		if op.Statement.Answer == nil || op.Statement.Undescribed {
			continue
		}
		check := &pointerCheck{set: set, op: op, rows: rows, used: used}
		entry, err := d.entry(op)
		if err != nil {
			problems = append(problems, op.Key()+": "+err.Error())
			continue
		}
		check.body(entry)
		check.answers(entry)
		check.parameters(d, entry)
		problems = append(problems, check.problems...)
	}
	for _, key := range slices.Sorted(maps.Keys(rows)) {
		if !used[key] {
			problems = append(problems, fmt.Sprintf("the list of known differences has a row for %s, which points at no shape written in place", key))
		}
	}
	return problems
}

func (d *Description) entry(op Operation) (*pathEntry, error) {
	var item map[string]yaml.Node
	for path, methods := range d.doc.Paths {
		if pathParam.ReplaceAllString(path, "{}") == pathParam.ReplaceAllString(op.Route, "{}") {
			item = methods
		}
	}
	if item == nil {
		return nil, fmt.Errorf("the API description has no path entry %s", op.Route)
	}
	node, ok := item[strings.ToLower(op.Method)]
	if !ok {
		return nil, fmt.Errorf("the path entry has no %s", strings.ToLower(op.Method))
	}
	var entry pathEntry
	if err := node.Decode(&entry); err != nil {
		return nil, err
	}
	return &entry, nil
}

func (c *pointerCheck) fail(format string, args ...any) {
	c.problems = append(c.problems, c.op.Key()+fmt.Sprintf(format, args...))
}

func (c *pointerCheck) body(entry *pathEntry) {
	var written *tree
	if entry.RequestBody != nil {
		written = entry.RequestBody.Content["application/json"].Schema
	}
	switch {
	case c.op.Statement.Body == nil && written != nil:
		c.fail(": the path entry describes a JSON body, and the handler states none")
	case c.op.Statement.Body != nil && written == nil:
		c.fail(": the handler states a body, and the path entry describes no JSON body")
	case c.op.Statement.Body != nil:
		c.pointsAt("body", written, c.set.Of(c.op.Statement.Body))
	}
}

func (c *pointerCheck) answers(entry *pathEntry) {
	answered := false
	for _, status := range slices.Sorted(maps.Keys(entry.Responses)) {
		answer, ok := entry.Responses[status].Content["application/json"]
		if !ok || !strings.HasPrefix(status, "2") {
			continue
		}
		answered = true
		c.pointsAt("answer "+status, answer.Schema, c.set.Of(c.op.Statement.Answer))
	}
	if !answered {
		c.fail(": the path entry has no JSON answer with a 2xx status for the stated answer")
	}
}

func (c *pointerCheck) pointsAt(what string, written *tree, stated *Schema) {
	diff := differences(stated.plain(), written)
	if len(diff) == 0 {
		return
	}
	key := " " + what
	name, named := strings.CutPrefix(stated.Ref, refPrefix)
	if written == nil || written.object == nil || !named || written.object["$ref"] != nil {
		for _, d := range diff {
			c.fail("%s: %s", key, d)
		}
		return
	}
	inPlace := differences(c.set.shapes[name].plain(), written)
	row, listed := c.rows[c.op.Key()+key]
	c.used[c.op.Key()+key] = listed
	switch {
	case len(inPlace) == 0:
		c.fail("%s: the shape written in place equals the Go shape %s: point the path entry at '%s%s'", key, name, refPrefix, name)
	case !listed:
		c.fail("%s: the shape written in place differs from the Go shape %s and has no row in the list of known differences:\n  %s", key, name, strings.Join(inPlace, "\n  "))
	case !slices.Equal(inPlace, row.What):
		c.fail("%s: the shape written in place differs from the Go shape %s in other ways than its row says:\n  %s", key, name, strings.Join(inPlace, "\n  "))
	}
}

func (c *pointerCheck) parameters(d *Description, entry *pathEntry) {
	var documented []string
	for _, param := range entry.Parameters {
		if param.Ref != "" {
			shared := d.doc.Components.Parameters[strings.TrimPrefix(param.Ref, "#/components/parameters/")]
			param = parameter{Name: shared.Name, In: shared.In}
		}
		if param.In == "path" {
			documented = append(documented, param.Name)
		}
	}
	matches := pathParam.FindAllStringSubmatch(c.op.Route, -1)
	routed := make([]string, 0, len(matches))
	for _, m := range matches {
		routed = append(routed, m[1])
	}
	slices.Sort(documented)
	slices.Sort(routed)
	if !slices.Equal(documented, routed) {
		c.fail(": the path entry names the path parameters %v, the route %v", documented, routed)
	}
}
