// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	jsonv2 "encoding/json/v2"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
)

func (s *Set) Fits(schema *Schema, answer []byte) []string {
	value := &tree{}
	if err := jsonv2.Unmarshal(answer, value); err != nil {
		return []string{"answer: not JSON: " + err.Error()}
	}
	var problems []string
	s.fits("answer", schema, value, &problems)
	return problems
}

func (s *Set) resolve(schema *Schema) *Schema {
	for schema.Ref != "" {
		schema = s.shapes[strings.TrimPrefix(schema.Ref, refPrefix)]
	}
	return schema
}

func (s *Set) properties(schema *Schema) map[string]*Schema {
	schema = s.resolve(schema)
	out := map[string]*Schema{}
	for _, part := range schema.AllOf {
		maps.Copy(out, s.properties(part))
	}
	for _, p := range schema.Properties {
		out[p.Name] = p.Schema
	}
	return out
}

func (s *Set) required(schema *Schema) []string {
	schema = s.resolve(schema)
	out := slices.Clone(schema.Required)
	for _, part := range schema.AllOf {
		out = append(out, s.required(part)...)
	}
	return out
}

func (s *Set) fits(path string, schema *Schema, value *tree, problems *[]string) {
	if value.isNull() {
		if !schema.canBeNull {
			*problems = append(*problems, path+": null, and the shape cannot be null")
		}
		return
	}
	schema = s.resolve(schema)
	kind := schema.Type
	if len(schema.AllOf) > 0 {
		kind = "object"
	}
	switch {
	case value.object != nil:
		s.fitsObject(path, schema, kind, value.object, problems)
	case value.isList:
		if kind != "array" && kind != "" {
			*problems = append(*problems, fmt.Sprintf("%s: a list, and the shape is %s", path, kind))
			return
		}
		for i, item := range value.list {
			if schema.Items != nil {
				s.fits(fmt.Sprintf("%s[%d]", path, i), schema.Items, item, problems)
			}
		}
	default:
		fitsScalar(path, schema, kind, value.value, problems)
	}
}

func (s *Set) fitsObject(path string, schema *Schema, kind string, v map[string]*tree, problems *[]string) {
	if kind != "object" {
		if kind != "" {
			*problems = append(*problems, fmt.Sprintf("%s: an object, and the shape is %s", path, kind))
		}
		return
	}
	for _, name := range s.required(schema) {
		if _, ok := v[name]; !ok {
			*problems = append(*problems, path+"."+name+": missing, and the shape requires it")
		}
	}
	props := s.properties(schema)
	for _, key := range slices.Sorted(maps.Keys(v)) {
		switch {
		case props[key] != nil:
			s.fits(path+"."+key, props[key], v[key], problems)
		case schema.AdditionalProperties != nil:
			s.fits(path+"."+key, schema.AdditionalProperties, v[key], problems)
		default:
			*problems = append(*problems, path+"."+key+": the shape has no such field")
		}
	}
}

func fitsScalar(path string, schema *Schema, kind string, value any, problems *[]string) {
	var got string
	accepts := []string{""}
	switch v := value.(type) {
	case string:
		got, accepts = "a string", append(accepts, "string")
		if len(schema.Enum) > 0 && !slices.Contains(schema.Enum, v) {
			*problems = append(*problems, fmt.Sprintf("%s: %q is not one of %v", path, v, schema.Enum))
		}
	case bool:
		got, accepts = "a boolean", append(accepts, "boolean")
	case float64:
		got, accepts = "a number", append(accepts, "number", "integer")
		if kind == "integer" && math.Trunc(v) != v {
			*problems = append(*problems, fmt.Sprintf("%s: %v is not a whole number", path, v))
		}
	default:
		return
	}
	if !slices.Contains(accepts, kind) {
		*problems = append(*problems, fmt.Sprintf("%s: %s, and the shape is %s", path, got, kind))
	}
}
