// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"encoding/json/jsontext"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/expr-lang/expr/file"
	"github.com/expr-lang/expr/parser/lexer"
)

type standInPlace int

const (
	noStandInPlace standInPlace = iota
	standInItems
	standInConstants
	standInAsText
)

const (
	searchTorrentsName    = "search_torrents"
	summarizeTorrentsName = "summarize_torrents"
	previewAutomationName = "preview_automation"
	dryRunAutomationName  = "dry_run_automation"
	saveAutomationName    = "save_automation"
	readLogsName          = "read_logs"

	filterTextPlace     = "/filter/text"
	filterExprPlace     = "/filter/expression"
	logTextPlace        = "/text"
	rulePlace           = "/rule/"
	ruleConditionsPlace = "/rule/conditions/"
	ruleValueName       = "value"
	resultGUIDName      = "guid"
	itemSeparators      = "|, \t\r\n"
	stringQuotes        = "\"'`"
)

var (
	filterTools  = []string{searchTorrentsName, summarizeTorrentsName, changeTorrentsName, deleteTorrentsName}
	ruleTools    = []string{previewAutomationName, dryRunAutomationName, saveAutomationName}
	hashSuffixes = []string{"hash", "hashes"}
)

func standInPlaceOf(tool string, at *jsontext.Decoder) (standInPlace, jsontext.Pointer) {
	depth := at.StackDepth()
	kind, length := at.StackIndex(depth)
	pointer := at.StackPointer()
	if depth == 0 || kind == '{' && length%2 == 1 {
		return noStandInPlace, pointer
	}
	name, inList := pointer.LastToken(), kind == '['
	if inList {
		name = ""
		if holder, _ := at.StackIndex(depth - 1); holder == '{' {
			name = pointer.Parent().LastToken()
		}
	}
	place := string(pointer)
	inRule := slices.Contains(ruleTools, tool) && strings.HasPrefix(place, rulePlace)
	inFilter := slices.Contains(filterTools, tool)
	switch {
	case inRule && !inList && name == ruleValueName && strings.HasPrefix(place, ruleConditionsPlace):
		return standInItems, pointer
	case inRule:
		return noStandInPlace, pointer
	case takesStandIn(name), inFilter && place == filterTextPlace:
		return standInItems, pointer
	case inFilter && place == filterExprPlace:
		return standInConstants, pointer
	case tool == readLogsName && place == logTextPlace:
		return standInAsText, pointer
	}
	return noStandInPlace, pointer
}

func takesStandIn(name string) bool {
	name = strings.ToLower(name)
	return name == resultGUIDName || slices.ContainsFunc(hashSuffixes, func(suffix string) bool { return strings.HasSuffix(name, suffix) })
}

func (s standIns) restoreArgument(tool string, at *jsontext.Decoder, text string) (string, error) {
	if link, cut := firstCutLink(text); cut {
		return "", fmt.Errorf("%s is a link that qui cut: qui gives an MCP client no link past its host, and no tool takes a cut link back, so do this in qui", link)
	}
	if !strings.Contains(text, standInPrefix) {
		return text, nil
	}
	place, pointer := standInPlaceOf(tool, at)
	switch place {
	case standInItems:
		return s.restoreItems(text)
	case standInConstants:
		return s.restoreConstants(text)
	case standInAsText:
		return text, nil
	case noStandInPlace:
	}
	standIn, err := s.standInIn(text)
	_, isLink := nextLink(text, 0)
	switch {
	case err != nil || standIn == "":
		return text, err
	case isLink || strings.Contains(strings.ToLower(text), magnetScheme+":"):
		return "", fmt.Errorf("the argument %s is a link with a torrent hash of qui in it: a link takes the hash out of qui, so no tool takes it, and the user does this in qui", pointer)
	}
	return "", fmt.Errorf("the argument %s holds %s, a torrent hash of qui, and that argument takes no torrent hash; "+
		"a tool takes one in hash or hashes, in the text or the expression of a torrent filter, and in the value of a HASH condition of a rule", pointer, standIn)
}

func (s standIns) hashOf(item string) (string, bool) {
	body, found := strings.CutPrefix(item, standInPrefix)
	if !found {
		return "", false
	}
	hash, size, ok := s.hashAtStartOf(body)
	return hash, ok && size == len(body)
}

func (s standIns) standInIn(text string) (string, error) {
	for rest := text; ; {
		_, after, found := strings.Cut(rest, standInPrefix)
		if !found {
			return "", nil
		}
		body := after[:len(after)-len(strings.TrimLeft(after, standInLetters))]
		if _, size, ok := s.hashAtStartOf(body); ok {
			return standInPrefix + body[:size], nil
		}
		if len(body) >= v1StandInSize {
			return "", fmt.Errorf("%s%s is not a torrent hash that this qui gave to this API key since it started; search for the torrent again", standInPrefix, body)
		}
		rest = after
	}
}

func (s standIns) restoreItems(text string) (string, error) {
	var out strings.Builder
	for rest := text; rest != ""; {
		size := strings.IndexAny(rest, itemSeparators)
		if size < 0 {
			size = len(rest)
		}
		item := rest[:size]
		hash, whole := s.hashOf(item)
		if !whole {
			standIn, err := s.standInIn(item)
			switch {
			case err != nil:
				return "", err
			case standIn != "":
				return "", fmt.Errorf("%q has a torrent hash of qui with other text joined to it; pass the hash as it came, with nothing joined to it", item)
			}
			hash = item
		}
		out.WriteString(hash)
		next := min(size+1, len(rest))
		out.WriteString(rest[size:next])
		rest = rest[next:]
	}
	return out.String(), nil
}

func lexed(expression string) ([]lexer.Token, bool) {
	tokens, err := lexer.Lex(file.NewSource(expression))
	return tokens, err == nil
}

func (s standIns) restoreConstants(expression string) (string, error) {
	tokens, readable := lexed(expression)
	if !readable {
		return expression, nil
	}
	starts := make([]int, 0, len(expression)+1)
	for at := range expression {
		starts = append(starts, at)
	}
	starts = append(starts, len(expression))
	var out strings.Builder
	copied := 0
	for _, token := range tokens {
		hash, whole := s.hashOf(token.Value)
		if token.Kind != lexer.String || !whole || token.From < 0 || token.To >= len(starts) || token.To-token.From < 2 {
			continue
		}
		from, to := starts[token.From], starts[token.To]
		if from < copied || !strings.ContainsRune(stringQuotes, rune(expression[from])) || expression[from] != expression[to-1] {
			continue
		}
		if err := s.outsideConstant(expression[copied:from]); err != nil {
			return "", err
		}
		out.WriteString(expression[copied:from])
		out.WriteString(strconv.Quote(hash))
		copied = to
	}
	if err := s.outsideConstant(expression[copied:]); err != nil {
		return "", err
	}
	out.WriteString(expression[copied:])
	return out.String(), nil
}

func (s standIns) outsideConstant(text string) error {
	standIn, err := s.standInIn(text)
	if err != nil || standIn == "" {
		return err
	}
	return fmt.Errorf("the Expression filter holds %s, a torrent hash of qui, with other text around it; write the hash as a string constant of its own, as in Hash == %q", standIn, standIn)
}
