// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
	"sync"
	"unicode"

	"github.com/autobrr/qui/internal/models"
)

const (
	weightDescription = 1
	weightField       = 2
	weightName        = 3
	maxBodyDepth      = 4
)

type searchEntry struct {
	op     *Operation
	doc    *operationDoc
	tokens map[string]int
}

var searchIndex = sync.OnceValue(func() []searchEntry {
	described := apiDescriptions()
	ops := operationCatalog().operations
	index := make([]searchEntry, 0, len(ops))
	for _, op := range ops {
		entry := searchEntry{op: op, doc: described.of(op), tokens: map[string]int{}}
		entry.add(weightName, op.entry.Method, op.entry.Route)
		if entry.doc != nil {
			entry.add(weightName, entry.doc.Summary)
			entry.add(weightDescription, entry.doc.Description)
			for _, param := range entry.doc.Parameters {
				entry.add(weightField, param.Name)
				entry.addSchema(described, param.Schema, map[*apiSchema]bool{}, 0)
			}
			entry.addSchema(described, entry.doc.Body, map[*apiSchema]bool{}, 0)
		}
		index = append(index, entry)
	}
	return index
})

func (e *searchEntry) add(weight int, texts ...string) {
	for _, text := range texts {
		for _, token := range tokenize(text) {
			e.tokens[token] = max(e.tokens[token], weight)
		}
	}
}

func (e *searchEntry) addSchema(d *descriptions, schema *apiSchema, seen map[*apiSchema]bool, depth int) {
	schema = d.resolve(schema)
	if schema == nil || seen[schema] || depth > maxBodyDepth {
		return
	}
	seen[schema] = true
	for _, value := range schema.Enum {
		e.add(weightField, fmt.Sprint(value))
	}
	for name, child := range schema.Properties {
		e.add(weightField, name)
		e.addSchema(d, child, seen, depth+1)
	}
	e.addSchema(d, schema.Items, seen, depth+1)
	for _, child := range slices.Concat(schema.OneOf, schema.AllOf) {
		e.addSchema(d, child, seen, depth+1)
	}
}

func tokenize(text string) []string {
	var tokens []string
	for word := range strings.FieldsFuncSeq(text, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
		lower := strings.ToLower(word)
		tokens = append(tokens, lower)
		start := 0
		runes := []rune(word)
		for i := 1; i < len(runes); i++ {
			if unicode.IsUpper(runes[i]) && unicode.IsLower(runes[i-1]) {
				tokens = append(tokens, strings.ToLower(string(runes[start:i])))
				start = i
			}
		}
		if start > 0 {
			tokens = append(tokens, strings.ToLower(string(runes[start:])))
		}
	}
	return tokens
}

func stem(word string) string {
	if len(word) > 3 && strings.HasSuffix(word, "s") {
		return strings.TrimSuffix(word, "s")
	}
	return word
}

func (e *searchEntry) score(word string) int {
	root := stem(word)
	best := 0
	for token, weight := range e.tokens {
		switch {
		case token == word || token == root:
			best = max(best, 2*weight)
		case strings.HasPrefix(token, root):
			best = max(best, weight)
		}
	}
	return best
}

type searchHit struct {
	entry   searchEntry
	matched int
	score   int
}

func searchOperations(words string, area models.PermissionArea) []searchHit {
	var query []string
	for _, word := range tokenize(words) {
		if len(word) > 1 && !slices.Contains(query, word) {
			query = append(query, word)
		}
	}
	var hits []searchHit
	for _, entry := range searchIndex() {
		if area != "" && (entry.op.entry.Permission == nil || entry.op.entry.Permission.Area != area) {
			continue
		}
		hit := searchHit{entry: entry}
		for _, word := range query {
			if score := entry.score(word); score > 0 {
				hit.matched++
				hit.score += score
			}
		}
		if hit.matched > 0 || len(query) == 0 {
			hits = append(hits, hit)
		}
	}
	slices.SortFunc(hits, func(a, b searchHit) int {
		return cmp.Or(cmp.Compare(b.matched, a.matched), cmp.Compare(b.score, a.score), cmp.Compare(a.entry.op.key(), b.entry.op.key()))
	})
	return hits
}
