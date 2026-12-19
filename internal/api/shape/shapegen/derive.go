// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	"encoding"
	"encoding/json"
	jsonv2 "encoding/json/v2"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

type Tables struct {
	Names      map[string]string
	Notes      map[string]map[string]string
	ClosedSets []reflect.Type
}

type WireShaper interface {
	WireShape() Schema
}

type Set struct {
	tables  Tables
	shapes  map[string]*Schema
	names   map[reflect.Type]string
	used    map[string]bool
	walking map[reflect.Type]bool
	errs    []error
}

func NewSet(tables Tables) *Set {
	return &Set{tables: tables, shapes: map[string]*Schema{}, names: map[reflect.Type]string{}, used: map[string]bool{}, walking: map[reflect.Type]bool{}}
}

func (s *Set) Shapes() map[string]*Schema {
	return s.shapes
}

func (s *Set) Err() error {
	errs := slices.Clone(s.errs)
	for typeName, rows := range s.tables.Notes {
		named, known := s.namedOf(typeName)
		if !known {
			errs = append(errs, fmt.Errorf("the table holds a row for %s, which no stated shape uses", typeName))
			continue
		}
		for field := range rows {
			if field != "" && s.shapes[named].Property(field) == nil {
				errs = append(errs, fmt.Errorf("the table holds a row for %s.%s, which names no field", typeName, field))
			}
		}
	}
	for typeName := range s.tables.Names {
		if !s.used[typeName] {
			errs = append(errs, fmt.Errorf("the table names the shape of %s, which no stated shape uses", typeName))
		}
	}
	return errors.Join(errs...)
}

func (s *Set) namedOf(typeName string) (string, bool) {
	for t, name := range s.names {
		if t.String() == typeName {
			return name, true
		}
	}
	return "", false
}

func (s *Set) fail(format string, args ...any) *Schema {
	s.errs = append(s.errs, fmt.Errorf(format, args...))
	return &Schema{}
}

var (
	timeType      = reflect.TypeFor[time.Time]()
	ownJSON       = []reflect.Type{reflect.TypeFor[json.Marshaler](), reflect.TypeFor[encoding.TextMarshaler](), reflect.TypeFor[jsonv2.MarshalerTo](), reflect.TypeFor[json.Unmarshaler](), reflect.TypeFor[encoding.TextUnmarshaler](), reflect.TypeFor[jsonv2.UnmarshalerFrom]()}
	wireShaper    = reflect.TypeFor[WireShaper]()
	incognitoKind = []string{"torrentName", "hash", "tracker", "trackerMessage", "savePath", "filePath", "category", "tag", "tags", "comment", "createdBy", "peerAddress", "reason"}
)

func ownsItsJSON(t reflect.Type) bool {
	for _, m := range ownJSON {
		if t.Implements(m) || reflect.PointerTo(t).Implements(m) {
			return true
		}
	}
	return false
}

func (s *Set) Of(t reflect.Type) *Schema {
	nullable := false
	for t.Kind() == reflect.Pointer {
		t, nullable = t.Elem(), true
	}
	schema := s.of(t)
	schema.canBeNull = nullable || schema.canBeNull
	return schema
}

func (s *Set) of(t reflect.Type) *Schema {
	if t == timeType {
		return &Schema{Type: "string"}
	}
	if t.Implements(wireShaper) {
		wire := reflect.Zero(t).Interface().(WireShaper).WireShape()
		return &wire
	}
	if ownsItsJSON(t) {
		return s.fail("%s reads or writes its own JSON and states no wire shape beside its reader or writer", t)
	}
	switch t.Kind() {
	case reflect.Bool:
		return &Schema{Type: "boolean"}
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64, reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return &Schema{Type: "integer"}
	case reflect.Float32, reflect.Float64:
		return &Schema{Type: "number"}
	case reflect.String:
		return &Schema{Type: "string"}
	case reflect.Interface:
		return &Schema{canBeNull: true}
	case reflect.Slice, reflect.Array:
		if t.Elem().Kind() == reflect.Uint8 && t.Kind() == reflect.Slice {
			return &Schema{Type: "string", canBeNull: true}
		}
		return &Schema{Type: "array", Items: s.Of(t.Elem()), canBeNull: t.Kind() == reflect.Slice}
	case reflect.Map:
		return &Schema{Type: "object", AdditionalProperties: s.Of(t.Elem()), canBeNull: true}
	case reflect.Struct:
		if t.Name() == "" {
			return s.object(t)
		}
		return &Schema{Ref: refPrefix + s.named(t)}
	default:
		return s.fail("%s has no JSON form", t)
	}
}

func (s *Set) named(t reflect.Type) string {
	if name, ok := s.names[t]; ok {
		return name
	}
	name := t.Name()
	if override, ok := s.tables.Names[t.String()]; ok {
		name = override
		s.used[t.String()] = true
	}
	if strings.ContainsAny(name, "[]") {
		s.fail("%s is a generic type: give its shape a name in the table", t)
	}
	if _, taken := s.shapes[name]; taken {
		s.fail("two Go types take the shape name %s, one is %s: give one a name in the table", name, t)
	}
	s.names[t] = name
	s.shapes[name] = &Schema{}
	*s.shapes[name] = *s.object(t)
	if note, ok := s.tables.Notes[t.String()][""]; ok {
		s.applyShapeNote(s.shapes[name], t, reflect.StructTag(note))
	}
	return name
}

func (s *Set) applyShapeNote(schema *Schema, t reflect.Type, tag reflect.StructTag) {
	schema.Description = tag.Get("desc")
	if v, ok := tag.Lookup("minProperties"); ok {
		schema.Numbers = append(schema.Numbers, Number{"minProperties", v})
	}
	if v, ok := tag.Lookup("title"); ok {
		schema.Title = v
	}
	if strings.Trim(string(tag), " ") != "" && schema.Description == "" && schema.Title == "" && len(schema.Numbers) == 0 {
		s.fail("the table row of the shape %s holds no text and no mark", t)
	}
}

type jsonField struct {
	name      string
	omittable bool
}

func jsonName(f reflect.StructField) (jsonField, bool) {
	tag := f.Tag.Get("json")
	if tag == "-" {
		return jsonField{}, false
	}
	name, opts, _ := strings.Cut(tag, ",")
	field := jsonField{name: name}
	for opt := range strings.SplitSeq(opts, ",") {
		if opt == "omitempty" || opt == "omitzero" {
			field.omittable = true
		}
	}
	return field, true
}

func (s *Set) object(t reflect.Type) *Schema {
	schema := &Schema{Type: "object"}
	s.fields(t, schema)
	if len(schema.AllOf) > 0 {
		own := &Schema{Type: "object", Properties: schema.Properties, Required: schema.Required}
		parts := schema.AllOf
		if len(own.Properties) > 0 {
			parts = append(parts, own)
		}
		return &Schema{AllOf: parts}
	}
	return schema
}

func (s *Set) fields(t reflect.Type, schema *Schema) {
	if s.walking[t] {
		return
	}
	s.walking[t] = true
	defer delete(s.walking, t)
	for f := range t.Fields() {
		field, ok := jsonName(f)
		if !ok {
			continue
		}
		if f.Anonymous && field.name == "" {
			embedded := f.Type
			if embedded.Kind() == reflect.Pointer {
				embedded = embedded.Elem()
			}
			if embedded.Kind() == reflect.Struct {
				if flags(f.Tag)["allOf"] {
					schema.AllOf = append(schema.AllOf, &Schema{Ref: refPrefix + s.named(embedded)})
					continue
				}
				s.fields(embedded, schema)
				continue
			}
		}
		if !f.IsExported() {
			continue
		}
		if field.name == "" {
			field.name = f.Name
		}
		if schema.Property(field.name) != nil {
			s.fail("%s holds the JSON name %s twice", t, field.name)
			continue
		}
		tag := f.Tag
		if note, ok := s.tables.Notes[t.String()][field.name]; ok {
			tag = reflect.StructTag(note)
		}
		prop := s.field(t, f.Type, field, tag)
		if flags(tag)["required"] {
			schema.Required = append(schema.Required, field.name)
		}
		schema.Properties = append(schema.Properties, Property{field.name, prop})
	}
}

func flags(tag reflect.StructTag) map[string]bool {
	set := map[string]bool{}
	for flag := range strings.SplitSeq(tag.Get("api"), ",") {
		if flag != "" {
			set[flag] = true
		}
	}
	return set
}

var knownFlags = []string{"required", "nullable", "enum", "readOnly", "writeOnly", "deprecated", "allOf"}

func (s *Set) field(owner, t reflect.Type, field jsonField, tag reflect.StructTag) *Schema {
	where := owner.String() + "." + field.name
	base := s.Of(t)
	prop := base
	if base.Ref != "" {
		prop = &Schema{Ref: base.Ref, canBeNull: base.canBeNull}
	} else {
		copied := *base
		prop = &copied
	}
	set := flags(tag)
	for flag := range set {
		if !slices.Contains(knownFlags, flag) {
			s.fail("%s: the api tag names %q, which is no mark", where, flag)
		}
	}
	if set["required"] && field.omittable {
		s.fail("%s: a required field has an omit option", where)
	}
	if set["nullable"] {
		if !prop.canBeNull {
			s.fail("%s: a field that can be null has a Go type that cannot be null", where)
		}
		prop.Nullable = true
	}
	prop.ReadOnly, prop.WriteOnly, prop.Deprecated = set["readOnly"], set["writeOnly"], set["deprecated"]
	if set["enum"] {
		s.listValues(where, t, prop)
	}
	prop.Description = tag.Get("desc")
	prop.Format = tag.Get("format")
	prop.Title = tag.Get("title")
	if kind, ok := tag.Lookup("incognito"); ok {
		if !slices.Contains(incognitoKind, kind) {
			s.fail("%s: %q is no Incognito kind", where, kind)
		}
		prop.Incognito = kind
	}
	for _, keyword := range []string{"minimum", "exclusiveMinimum", "maximum", "minItems", "maxItems", "minLength", "maxLength", "minProperties"} {
		if v, ok := tag.Lookup(keyword); ok {
			prop.Numbers = append(prop.Numbers, Number{keyword, v})
		}
	}
	if v, ok := tag.Lookup("default"); ok {
		prop.Default = value(prop.Type, v)
	}
	if v, ok := tag.Lookup("example"); ok {
		prop.Example = value(prop.Type, v)
	}
	return prop
}

func (s *Set) listValues(where string, t reflect.Type, prop *Schema) {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	target := prop
	if t.Kind() == reflect.Slice {
		t = t.Elem()
		copied := *prop.Items
		target = &copied
		prop.Items = target
	}
	if !slices.Contains(s.tables.ClosedSets, t) {
		s.fail("%s: a field that lists its values has the type %s, which is no listed closed set", where, t)
		return
	}
	values, err := closedSetValues(t)
	if err != nil {
		s.fail("%s: %w", where, err)
		return
	}
	target.Enum = values
}

func value(jsonType, raw string) any {
	if jsonType == "string" {
		return raw
	}
	var parsed any
	if err := yaml.Unmarshal([]byte(raw), &parsed); err != nil {
		return raw
	}
	return parsed
}
