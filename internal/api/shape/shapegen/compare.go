// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	"fmt"
	"maps"
	"slices"
	"strings"
)

func differences(generated, written *tree) []string {
	var out []string
	differ("", normalize(generated), normalize(written), &out)
	return out
}

func normalize(t *tree) *tree {
	switch {
	case t == nil:
		return nil
	case t.object != nil:
		out := &tree{object: make(map[string]*tree, len(t.object))}
		for key, child := range t.object {
			if key == "required" && child.isList {
				sorted := slices.Clone(child.list)
				slices.SortFunc(sorted, func(a, b *tree) int { return strings.Compare(a.String(), b.String()) })
				out.object[key] = &tree{isList: true, list: sorted}
				continue
			}
			out.object[key] = normalize(child)
		}
		return out
	case t.isList:
		out := &tree{isList: true, list: make([]*tree, len(t.list))}
		for i, item := range t.list {
			out.list[i] = normalize(item)
		}
		return out
	default:
		return t
	}
}

func differ(path string, generated, written *tree, out *[]string) {
	if generated == nil || written == nil {
		if generated != written {
			*out = append(*out, fmt.Sprintf("%s: the API description has %s, the Go shape has %s", where(path), show(written), show(generated)))
		}
		return
	}
	if generated.isList && written.isList && len(generated.list) == len(written.list) && allObjects(generated.list) && allObjects(written.list) {
		for i := range generated.list {
			differ(fmt.Sprintf("%s[%d]", path, i), generated.list[i], written.list[i], out)
		}
		return
	}
	if generated.object == nil || written.object == nil {
		if !generated.equal(written) {
			*out = append(*out, fmt.Sprintf("%s: the API description has %s, the Go shape has %s", where(path), show(written), show(generated)))
		}
		return
	}
	keys := slices.Sorted(maps.Keys(generated.object))
	for key := range written.object {
		if _, ok := generated.object[key]; !ok {
			keys = append(keys, key)
		}
	}
	slices.Sort(keys)
	for _, key := range keys {
		gv, inG := generated.object[key]
		wv, inW := written.object[key]
		next := key
		if path != "" {
			next = path + "." + key
		}
		switch {
		case !inG:
			*out = append(*out, fmt.Sprintf("%s: the API description has %s, the Go shape has none", next, show(wv)))
		case !inW:
			*out = append(*out, fmt.Sprintf("%s: the API description has none, the Go shape has %s", next, show(gv)))
		default:
			differ(next, gv, wv, out)
		}
	}
}

func allObjects(list []*tree) bool {
	for _, item := range list {
		if item.object == nil {
			return false
		}
	}
	return true
}

func where(path string) string {
	if path == "" {
		return "the shape"
	}
	return path
}

func show(t *tree) string {
	if t == nil {
		return "<nil>"
	}
	return t.String()
}
