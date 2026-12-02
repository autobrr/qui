// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"

	"gopkg.in/yaml.v3"

	"github.com/autobrr/qui/internal/web/swagger"
)

type apiSchema struct {
	Ref                  string                `yaml:"$ref" json:"$ref,omitempty"`
	Title                string                `yaml:"title" json:"title,omitempty"`
	Type                 string                `yaml:"type" json:"type,omitempty"`
	Format               string                `yaml:"format" json:"format,omitempty"`
	Description          string                `yaml:"description" json:"description,omitempty"`
	Nullable             bool                  `yaml:"nullable" json:"nullable,omitzero"`
	Deprecated           bool                  `yaml:"deprecated" json:"deprecated,omitzero"`
	Enum                 []any                 `yaml:"enum" json:"enum,omitempty"`
	Default              any                   `yaml:"default" json:"default,omitempty"`
	Example              any                   `yaml:"example" json:"example,omitempty"`
	Minimum              *float64              `yaml:"minimum" json:"minimum,omitempty"`
	Maximum              *float64              `yaml:"maximum" json:"maximum,omitempty"`
	MinItems             *int                  `yaml:"minItems" json:"minItems,omitempty"`
	MaxItems             *int                  `yaml:"maxItems" json:"maxItems,omitempty"`
	MinLength            *int                  `yaml:"minLength" json:"minLength,omitempty"`
	MaxLength            *int                  `yaml:"maxLength" json:"maxLength,omitempty"`
	Pattern              string                `yaml:"pattern" json:"pattern,omitempty"`
	Required             []string              `yaml:"required" json:"required,omitempty"`
	Properties           map[string]*apiSchema `yaml:"properties" json:"properties,omitempty"`
	Items                *apiSchema            `yaml:"items" json:"items,omitempty"`
	AdditionalProperties any                   `yaml:"additionalProperties" json:"additionalProperties,omitempty"`
	OneOf                []*apiSchema          `yaml:"oneOf" json:"oneOf,omitempty"`
	AllOf                []*apiSchema          `yaml:"allOf" json:"allOf,omitempty"`
}

type apiParameter struct {
	Ref         string     `yaml:"$ref" json:"-"`
	Name        string     `yaml:"name" json:"name"`
	In          string     `yaml:"in" json:"in"`
	Required    bool       `yaml:"required" json:"required,omitzero"`
	Description string     `yaml:"description" json:"description,omitempty"`
	Schema      *apiSchema `yaml:"schema" json:"schema,omitempty"`
}

type apiMedia struct {
	Schema *apiSchema `yaml:"schema"`
}

type apiRequestBody struct {
	Required    bool                `yaml:"required"`
	Description string              `yaml:"description"`
	Content     map[string]apiMedia `yaml:"content"`
}

type apiOperation struct {
	Summary     string          `yaml:"summary"`
	Description string          `yaml:"description"`
	Parameters  []*apiParameter `yaml:"parameters"`
	RequestBody *apiRequestBody `yaml:"requestBody"`
}

type apiPathItem struct {
	Parameters []*apiParameter `yaml:"parameters"`
	Get        *apiOperation   `yaml:"get"`
	Put        *apiOperation   `yaml:"put"`
	Post       *apiOperation   `yaml:"post"`
	Delete     *apiOperation   `yaml:"delete"`
	Patch      *apiOperation   `yaml:"patch"`
}

func (item apiPathItem) method(method string) *apiOperation {
	switch method {
	case http.MethodGet:
		return item.Get
	case http.MethodPut:
		return item.Put
	case http.MethodPost:
		return item.Post
	case http.MethodDelete:
		return item.Delete
	case http.MethodPatch:
		return item.Patch
	}
	return nil
}

type apiDocument struct {
	Paths      map[string]apiPathItem `yaml:"paths"`
	Components struct {
		Parameters map[string]*apiParameter `yaml:"parameters"`
		Schemas    map[string]*apiSchema    `yaml:"schemas"`
	} `yaml:"components"`
}

type operationDoc struct {
	Summary      string
	Description  string
	Parameters   []*apiParameter
	Body         *apiSchema
	BodyType     string
	BodyRequired bool
}

type descriptions struct {
	byKey   map[string]*operationDoc
	schemas map[string]*apiSchema
}

const schemaRefPrefix = "#/components/schemas/"

var apiDescriptions = sync.OnceValue(func() *descriptions {
	spec, err := swagger.GetOpenAPISpec()
	if err != nil {
		panic(fmt.Sprintf("the API description does not load: %v", err))
	}
	var doc apiDocument
	if err := yaml.Unmarshal(spec, &doc); err != nil {
		panic(fmt.Sprintf("the API description does not parse: %v", err))
	}
	d := &descriptions{byKey: map[string]*operationDoc{}, schemas: doc.Components.Schemas}
	for path, item := range doc.Paths {
		route, ok := strings.CutPrefix(path, "/api")
		if !ok {
			continue
		}
		for _, method := range []string{http.MethodGet, http.MethodPut, http.MethodPost, http.MethodDelete, http.MethodPatch} {
			op := item.method(method)
			if op == nil {
				continue
			}
			d.byKey[describedKey(method, route)] = newOperationDoc(&doc, item.Parameters, op)
		}
	}
	return d
})

func describedKey(method, route string) string {
	return strings.ToLower(method + " " + route)
}

func newOperationDoc(doc *apiDocument, shared []*apiParameter, op *apiOperation) *operationDoc {
	out := &operationDoc{Summary: op.Summary, Description: strings.TrimSpace(op.Description)}
	own := doc.resolveParameters(op.Parameters)
	for _, param := range doc.resolveParameters(shared) {
		if !slices.ContainsFunc(own, func(o *apiParameter) bool { return o.In == param.In && o.Name == param.Name }) {
			out.Parameters = append(out.Parameters, param)
		}
	}
	out.Parameters = append(out.Parameters, own...)
	if op.RequestBody != nil {
		out.BodyRequired = op.RequestBody.Required
		for _, mediaType := range []string{"application/json", "multipart/form-data", "application/x-www-form-urlencoded"} {
			if media, ok := op.RequestBody.Content[mediaType]; ok {
				out.Body, out.BodyType = media.Schema, mediaType
				break
			}
		}
	}
	return out
}

func (doc *apiDocument) resolveParameters(params []*apiParameter) []*apiParameter {
	resolved := make([]*apiParameter, 0, len(params))
	for _, param := range params {
		if name, ok := strings.CutPrefix(param.Ref, "#/components/parameters/"); ok {
			param = doc.Components.Parameters[name]
		}
		if param != nil {
			resolved = append(resolved, param)
		}
	}
	return resolved
}

func (d *descriptions) of(op *Operation) *operationDoc {
	return d.byKey[describedKey(op.entry.Method, op.entry.Route)]
}

func (d *descriptions) resolve(schema *apiSchema) *apiSchema {
	for seen := 0; schema != nil && schema.Ref != "" && seen < 8; seen++ {
		schema = d.schemas[strings.TrimPrefix(schema.Ref, schemaRefPrefix)]
	}
	return schema
}

func (d *descriptions) referenced(roots ...*apiSchema) map[string]*apiSchema {
	found := map[string]*apiSchema{}
	var walk func(*apiSchema)
	walk = func(schema *apiSchema) {
		if schema == nil {
			return
		}
		if name, ok := strings.CutPrefix(schema.Ref, schemaRefPrefix); ok {
			if _, seen := found[name]; seen {
				return
			}
			found[name] = d.schemas[name]
			walk(d.schemas[name])
			return
		}
		for _, child := range schema.Properties {
			walk(child)
		}
		walk(schema.Items)
		for _, child := range slices.Concat(schema.OneOf, schema.AllOf) {
			walk(child)
		}
	}
	for _, root := range roots {
		walk(root)
	}
	return found
}
