// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	"encoding/json/jsontext"
	jsonv2 "encoding/json/v2"
	"fmt"
	"maps"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

type tree struct {
	object map[string]*tree
	list   []*tree
	isList bool
	value  any
}

func (t *tree) UnmarshalYAML(node *yaml.Node) error {
	switch node.Kind {
	case yaml.AliasNode:
		return t.UnmarshalYAML(node.Alias)
	case yaml.MappingNode:
		t.object = make(map[string]*tree, len(node.Content)/2)
		for i := 0; i+1 < len(node.Content); i += 2 {
			child := &tree{}
			if err := child.UnmarshalYAML(node.Content[i+1]); err != nil {
				return err
			}
			t.object[node.Content[i].Value] = child
		}
	case yaml.SequenceNode:
		t.isList = true
		t.list = make([]*tree, len(node.Content))
		for i, item := range node.Content {
			t.list[i] = &tree{}
			if err := t.list[i].UnmarshalYAML(item); err != nil {
				return err
			}
		}
	default:
		return node.Decode(&t.value)
	}
	return nil
}

func (t *tree) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	switch dec.PeekKind() {
	case '{':
		if _, err := dec.ReadToken(); err != nil {
			return err
		}
		t.object = map[string]*tree{}
		for dec.PeekKind() != '}' {
			token, err := dec.ReadToken()
			if err != nil {
				return err
			}
			key := token.String()
			child := &tree{}
			if err := child.UnmarshalJSONFrom(dec); err != nil {
				return err
			}
			t.object[key] = child
		}
		_, err := dec.ReadToken()
		return err
	case '[':
		if _, err := dec.ReadToken(); err != nil {
			return err
		}
		t.isList = true
		for dec.PeekKind() != ']' {
			item := &tree{}
			if err := item.UnmarshalJSONFrom(dec); err != nil {
				return err
			}
			t.list = append(t.list, item)
		}
		_, err := dec.ReadToken()
		return err
	default:
		return jsonv2.UnmarshalDecode(dec, &t.value)
	}
}

func (t *tree) isNull() bool {
	return t == nil || (t.object == nil && !t.isList && t.value == nil)
}

func (t *tree) equal(other *tree) bool {
	switch {
	case t.object != nil || other.object != nil:
		if t.object == nil || other.object == nil || len(t.object) != len(other.object) {
			return false
		}
		for key, child := range t.object {
			if theirs, ok := other.object[key]; !ok || !child.equal(theirs) {
				return false
			}
		}
		return true
	case t.isList || other.isList:
		return t.isList && other.isList && slices.EqualFunc(t.list, other.list, (*tree).equal)
	default:
		return t.value == other.value
	}
}

func (t *tree) String() string {
	switch {
	case t.object != nil:
		parts := make([]string, 0, len(t.object))
		for _, key := range slices.Sorted(maps.Keys(t.object)) {
			parts = append(parts, key+": "+t.object[key].String())
		}
		return "{" + strings.Join(parts, ", ") + "}"
	case t.isList:
		parts := make([]string, len(t.list))
		for i, item := range t.list {
			parts[i] = item.String()
		}
		return "[" + strings.Join(parts, " ") + "]"
	default:
		return fmt.Sprintf("%v", t.value)
	}
}
