// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package shapegen

import (
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strings"
)

func Differences(generated, written any) []string {
	var out []string
	differ("", normalize(generated), normalize(written), &out)
	return out
}

func normalize(v any) any {
	switch v := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(v))
		for key, value := range v {
			if key == "required" {
				if list, ok := value.([]any); ok {
					sorted := slices.Clone(list)
					slices.SortFunc(sorted, func(a, b any) int { return strings.Compare(fmt.Sprint(a), fmt.Sprint(b)) })
					out[key] = sorted
					continue
				}
			}
			out[key] = normalize(value)
		}
		return out
	case []any:
		out := make([]any, len(v))
		for i, value := range v {
			out[i] = normalize(value)
		}
		return out
	default:
		return v
	}
}

func differ(path string, generated, written any, out *[]string) {
	if gList, ok := generated.([]any); ok {
		if wList, ok := written.([]any); ok && len(gList) == len(wList) && allMaps(gList) && allMaps(wList) {
			for i := range gList {
				differ(fmt.Sprintf("%s[%d]", path, i), gList[i], wList[i], out)
			}
			return
		}
	}
	g, gMap := generated.(map[string]any)
	w, wMap := written.(map[string]any)
	if !gMap || !wMap {
		if !reflect.DeepEqual(generated, written) {
			*out = append(*out, fmt.Sprintf("%s: the API description has %s, the Go shape has %s", where(path), show(written), show(generated)))
		}
		return
	}
	for _, key := range slices.Sorted(maps.Keys(merged(g, w))) {
		gv, inG := g[key]
		wv, inW := w[key]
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

func allMaps(list []any) bool {
	for _, v := range list {
		if _, ok := v.(map[string]any); !ok {
			return false
		}
	}
	return true
}

func merged(a, b map[string]any) map[string]any {
	out := maps.Clone(a)
	maps.Copy(out, b)
	return out
}

func where(path string) string {
	if path == "" {
		return "the shape"
	}
	return path
}

func show(v any) string {
	if m, ok := v.(map[string]any); ok {
		parts := make([]string, 0, len(m))
		for _, key := range slices.Sorted(maps.Keys(m)) {
			parts = append(parts, key+": "+show(m[key]))
		}
		return "{" + strings.Join(parts, ", ") + "}"
	}
	return fmt.Sprintf("%v", v)
}
