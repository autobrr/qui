// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"bytes"
	"encoding/json/jsontext"
	"errors"
	"io"
	"slices"
	"strings"
)

var orderedOperations = []string{
	"GET /torrents/cross-instance",
	"POST /torznab/search",
	"POST /torznab/cross-seed/search",
}

type orderedPart struct {
	name    []byte
	value   []byte
	standIn string
}

func (s standIns) inStandInOrder(raw []byte) (jsontext.Value, error) {
	hidden, err := s.hideJSON(raw)
	if err != nil {
		return nil, err
	}
	if bytes.Count(hidden, []byte(standInPrefix)) < 2 {
		return hidden, nil
	}
	ordered, err := readInStandInOrder(jsontext.NewDecoder(bytes.NewReader(hidden), anyJSON))
	return ordered, err
}

func lineInStandInOrder(line string) string {
	body, ended := strings.CutSuffix(line, "\n")
	if strings.Count(body, standInPrefix) < 2 {
		return line
	}
	in := jsontext.NewDecoder(strings.NewReader(body), anyJSON)
	ordered, err := readInStandInOrder(in)
	if err != nil {
		return line
	}
	if _, err := in.ReadToken(); !errors.Is(err, io.EOF) {
		return line
	}
	if ended {
		return string(ordered) + "\n"
	}
	return string(ordered)
}

func readInStandInOrder(in *jsontext.Decoder) ([]byte, error) {
	kind := in.PeekKind()
	if kind != '[' && kind != '{' {
		value, err := in.ReadValue()
		return bytes.Clone(value), err
	}
	if _, err := in.ReadToken(); err != nil {
		return nil, err
	}
	var parts []orderedPart
	for next := in.PeekKind(); next != ']' && next != '}'; next = in.PeekKind() {
		var part orderedPart
		if kind == '{' {
			name, err := in.ReadValue()
			if err != nil {
				return nil, err
			}
			part.name = bytes.Clone(name)
		}
		value, err := readInStandInOrder(in)
		if err != nil {
			return nil, err
		}
		part.value, part.standIn = value, firstStandIn(value)
		if kind == '{' {
			part.standIn = firstStandIn(part.name)
		}
		parts = append(parts, part)
	}
	if _, err := in.ReadToken(); err != nil {
		return nil, err
	}
	putInStandInOrder(parts)

	opening, closing := byte('['), byte(']')
	if kind == '{' {
		opening, closing = '{', '}'
	}
	out := []byte{opening}
	for i, part := range parts {
		if i > 0 {
			out = append(out, ',')
		}
		if kind == '{' {
			out = append(append(out, part.name...), ':')
		}
		out = append(out, part.value...)
	}
	return append(out, closing), nil
}

func putInStandInOrder(parts []orderedPart) {
	var places []int
	var holders []orderedPart
	for i, part := range parts {
		if part.standIn != "" {
			places, holders = append(places, i), append(holders, part)
		}
	}
	slices.SortStableFunc(holders, func(a, b orderedPart) int { return strings.Compare(a.standIn, b.standIn) })
	for i, place := range places {
		parts[place] = holders[i]
	}
}

func firstStandIn(raw []byte) string {
	for rest := raw; ; {
		_, after, found := bytes.Cut(rest, []byte(standInPrefix))
		if !found {
			return ""
		}
		body := after[:len(after)-len(bytes.TrimLeft(after, standInLetters))]
		if len(body) >= v1StandInSize {
			return string(body)
		}
		rest = after
	}
}
