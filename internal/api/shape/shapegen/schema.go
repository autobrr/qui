// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	"strconv"

	"gopkg.in/yaml.v3"
)

const refPrefix = "#/components/schemas/"

type Property struct {
	Name   string
	Schema *Schema
}

type Schema struct {
	Ref                  string
	AllOf                []*Schema
	Type                 string
	Format               string
	Title                string
	Description          string
	Required             []string
	Properties           []Property
	Items                *Schema
	AdditionalProperties *Schema
	Enum                 []string
	Nullable             bool
	ReadOnly             bool
	WriteOnly            bool
	Deprecated           bool
	Numbers              []Number
	Default              any
	Example              any
	Incognito            string
	canBeNull            bool
}

type Number struct {
	Keyword string
	Value   string
}

func (s *Schema) Property(name string) *Schema {
	for _, p := range s.Properties {
		if p.Name == name {
			return p.Schema
		}
	}
	return nil
}

func (s *Schema) Node() *yaml.Node {
	node := &yaml.Node{Kind: yaml.MappingNode}
	add := func(key string, value *yaml.Node) {
		node.Content = append(node.Content, text(key), value)
	}
	if s.Ref != "" {
		add("$ref", text(s.Ref))
	}
	if len(s.AllOf) > 0 {
		list := &yaml.Node{Kind: yaml.SequenceNode}
		for _, part := range s.AllOf {
			list.Content = append(list.Content, part.Node())
		}
		add("allOf", list)
	}
	if s.Type != "" {
		add("type", text(s.Type))
	}
	if s.Format != "" {
		add("format", text(s.Format))
	}
	if s.Title != "" {
		add("title", text(s.Title))
	}
	if s.Description != "" {
		add("description", text(s.Description))
	}
	if len(s.Required) > 0 {
		list := &yaml.Node{Kind: yaml.SequenceNode, Style: yaml.FlowStyle}
		for _, name := range s.Required {
			list.Content = append(list.Content, text(name))
		}
		add("required", list)
	}
	if len(s.Properties) > 0 {
		props := &yaml.Node{Kind: yaml.MappingNode}
		for _, p := range s.Properties {
			props.Content = append(props.Content, text(p.Name), p.Schema.Node())
		}
		add("properties", props)
	}
	if s.Items != nil {
		add("items", s.Items.Node())
	}
	if s.AdditionalProperties != nil {
		add("additionalProperties", s.AdditionalProperties.Node())
	}
	if len(s.Enum) > 0 {
		list := &yaml.Node{Kind: yaml.SequenceNode, Style: yaml.FlowStyle}
		for _, value := range s.Enum {
			list.Content = append(list.Content, text(value))
		}
		add("enum", list)
	}
	for _, flag := range []struct {
		key string
		on  bool
	}{{"nullable", s.Nullable}, {"readOnly", s.ReadOnly}, {"writeOnly", s.WriteOnly}, {"deprecated", s.Deprecated}} {
		if flag.on {
			add(flag.key, &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!bool", Value: "true"})
		}
	}
	for _, n := range s.Numbers {
		add(n.Keyword, number(n.Value))
	}
	if s.Default != nil {
		add("default", scalar(s.Default))
	}
	if s.Example != nil {
		add("example", scalar(s.Example))
	}
	return node
}

func text(value string) *yaml.Node {
	return &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: value}
}

func number(value string) *yaml.Node {
	if _, err := strconv.ParseInt(value, 10, 64); err == nil {
		return &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!int", Value: value}
	}
	return &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!float", Value: value}
}

func scalar(value any) *yaml.Node {
	node := &yaml.Node{}
	if err := node.Encode(value); err != nil {
		return text("")
	}
	return node
}

func (s *Schema) plain() *tree {
	plain := &tree{}
	if err := plain.UnmarshalYAML(s.Node()); err != nil {
		return nil
	}
	return plain
}
