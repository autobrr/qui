// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"slices"
	"strings"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

type standInPlace int

const (
	noStandInPlace standInPlace = iota
	standInItems
	standInAsText
)

const (
	searchTorrentsName    = "search_torrents"
	summarizeTorrentsName = "summarize_torrents"
	previewAutomationName = "preview_automation"
	dryRunAutomationName  = "dry_run_automation"
	saveAutomationName    = "save_automation"
	readLogsName          = "read_logs"

	filterTextPlace = "/filter/text"
	logTextPlace    = "/text"
	rulePlace       = "/rule/"
	resultGUIDName  = "guid"
	itemSeparators  = "|, \t\r\n"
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
	name := pointer.LastToken()
	if kind == '[' {
		name = ""
		if holder, _ := at.StackIndex(depth - 1); holder == '{' {
			name = pointer.Parent().LastToken()
		}
	}
	place := string(pointer)
	switch {
	case slices.Contains(ruleTools, tool) && strings.HasPrefix(place, rulePlace):
		return noStandInPlace, pointer
	case takesStandIn(name), slices.Contains(filterTools, tool) && place == filterTextPlace:
		return standInItems, pointer
	case tool == readLogsName && place == logTextPlace:
		return standInAsText, pointer
	}
	return noStandInPlace, pointer
}

func takesStandIn(name string) bool {
	name = strings.ToLower(name)
	return name == resultGUIDName || slices.ContainsFunc(hashSuffixes, func(suffix string) bool { return strings.HasSuffix(name, suffix) })
}

func selectsTorrentHistory(arguments []byte) bool {
	var in operationInput
	if json.Unmarshal(arguments, &in) != nil || in.Query["groupBy"] != "torrent" {
		return false
	}
	if groupOf := in.Query["groupOf"]; groupOf != "" && groupOf != "torrent" {
		return false
	}
	op, err := operationCatalog().find(in.Operation)
	return err == nil && op.key() == "GET /instances/{instanceID}/transfer-history"
}

func (s standIns) restoreArgument(call *sdk.CallToolParamsRaw, at *jsontext.Decoder, text string) (string, error) {
	if link, cut := firstCutLink(text); cut {
		return "", fmt.Errorf("%s is a link that qui cut: qui gives an MCP client no link past its host, and no tool takes a cut link back, so do this in qui", link)
	}
	if !strings.Contains(text, standInPrefix) {
		return text, nil
	}
	place, pointer := standInPlaceOf(call.Name, at)
	switch place {
	case standInItems:
		return s.restoreItems(text)
	case standInAsText:
		return text, nil
	case noStandInPlace:
	}
	if call.Name == "read_operation" && pointer == "/query/group" && selectsTorrentHistory(call.Arguments) {
		if hash, ok := s.hashOf(text); ok {
			return hash, nil
		}
	}
	standIn, err := s.standInIn(text)
	_, isLink := nextLink(text, 0)
	switch {
	case err != nil || standIn == "":
		return text, err
	case isLink || strings.Contains(strings.ToLower(text), magnetScheme+":"):
		return "", fmt.Errorf("the argument %s is a link with a torrent hash of qui in it: a link takes the hash out of qui, so no tool takes it, and the user does this in qui", pointer)
	}
	return "", fmt.Errorf("the argument %s holds %s, a torrent hash of qui, and that argument takes no torrent hash", pointer, standIn)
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
