// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"fmt"
	"hash/maphash"
	"slices"
	"strconv"
	"strings"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/expr-lang/expr"
	"github.com/expr-lang/expr/ast"
	"github.com/expr-lang/expr/vm"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/pkg/infohash"
)

const (
	sortWithoutHash   = "added_on"
	sortByTracker     = "tracker"
	sortByTrackerHost = "tracker host"
)

var (
	hashEnvFields     = []string{"Hash", "InfohashV1", "InfohashV2"}
	unreadEnvFields   = []string{"Comment", "MagnetURI", "$env"}
	hiddenSortColumns = []string{"hash", "infohash_v1", "infohash_v2", "comment", "magnet_uri"}
	hashDigestSeed    = maphash.MakeSeed()
)

func hashDigest(hash string) string {
	if hash == "" {
		return ""
	}
	return strconv.FormatUint(maphash.String(hashDigestSeed, strings.ToLower(hash)), 16)
}

type hashlessProgram struct {
	program     *vm.Program
	wholeHashes bool
}

type hiddenReads struct {
	hashes   map[*ast.IdentifierNode]bool
	digested map[*ast.StringNode]bool
	hashText map[*ast.StringNode]bool
	unread   string
}

func (v *hiddenReads) Visit(node *ast.Node) {
	switch n := (*node).(type) {
	case *ast.IdentifierNode:
		switch {
		case slices.Contains(hashEnvFields, n.Value):
			if _, seen := v.hashes[n]; !seen {
				v.hashes[n] = false
			}
		case slices.Contains(unreadEnvFields, n.Value):
			v.unread = n.Value
		}
	case *ast.StringNode:
		if !v.digested[n] && infohash.HoldsRun(n.Value) {
			v.hashText[n] = true
		}
	case *ast.BinaryNode:
		if n.Operator != "==" && n.Operator != "!=" && n.Operator != "in" {
			return
		}
		v.compare(n.Left, &n.Right)
		v.compare(n.Right, &n.Left)
	}
}

func (v *hiddenReads) compare(field ast.Node, with *ast.Node) {
	identifier, isField := field.(*ast.IdentifierNode)
	if !isField || !slices.Contains(hashEnvFields, identifier.Value) || !v.digest(with, false) {
		return
	}
	v.digest(with, true)
	v.hashes[identifier] = true
}

func (v *hiddenReads) digest(node *ast.Node, patch bool) bool {
	switch n := (*node).(type) {
	case *ast.StringNode:
		if v.digested[n] {
			return true
		}
		hash, err := infohash.Parse(n.Value)
		if err == nil && patch {
			digested := &ast.StringNode{Value: hashDigest(hash.String())}
			v.digested[digested] = true
			delete(v.hashText, n)
			ast.Patch(node, digested)
		}
		return err == nil
	case *ast.ArrayNode:
		for i := range n.Nodes {
			if !v.digest(&n.Nodes[i], patch) {
				return false
			}
		}
		return len(n.Nodes) > 0
	}
	return false
}

func (v *hiddenReads) refusal() error {
	if v.unread != "" {
		return fmt.Errorf("this filter reads %s, and a reader with no Audience, such as an MCP client, gets no torrent comment, no magnet link and no info hash", v.unread)
	}
	for _, whole := range v.hashes {
		if !whole {
			return fmt.Errorf("this filter reads a part of an info hash; a reader with no Audience, such as an MCP client, can compare %s only to a whole torrent hash, with ==, != or in",
				strings.Join(hashEnvFields, ", "))
		}
	}
	if len(v.hashText) > 0 {
		return fmt.Errorf("this filter holds a torrent hash in a place that is no comparison with %s; a reader with no Audience, such as an MCP client, "+
			"can write a torrent hash only as a whole constant that ==, != or in compares with one of them", strings.Join(hashEnvFields, ", "))
	}
	return nil
}

func (sm *SyncManager) checkExpr(expression string, hidesHash bool) error {
	if hidesHash {
		_, err := sm.compileHashlessExpr(expression)
		return err
	}
	_, err := sm.compileExpr(expression)
	return err
}

func (sm *SyncManager) compileHashlessExpr(expression string) (hashlessProgram, error) {
	if compiled, ok := sm.hashlessExprCache.Get(expression); ok {
		return compiled, nil
	}
	reads := hiddenReads{hashes: map[*ast.IdentifierNode]bool{}, digested: map[*ast.StringNode]bool{}, hashText: map[*ast.StringNode]bool{}}
	program, err := expr.Compile(expression, expr.Env(qbt.Torrent{}), expr.AsBool(), expr.Patch(&reads))
	if err == nil {
		err = reads.refusal()
	}
	if err != nil {
		return hashlessProgram{}, err
	}
	compiled := hashlessProgram{program: program, wholeHashes: len(reads.hashes) > 0}
	if !sm.hashlessExprCache.Set(expression, compiled, 5*time.Minute) {
		log.Warn().Str("expr", expression).Msg("Failed to cache expression")
	}
	return compiled, nil
}

func hideHashAndComment(torrent *qbt.Torrent, digestHash bool) {
	torrent.Comment, torrent.MagnetURI = "", ""
	if !digestHash {
		torrent.Hash, torrent.InfohashV1, torrent.InfohashV2 = "", "", ""
		return
	}
	hash, digest := torrent.Hash, hashDigest(torrent.Hash)
	torrent.Hash = digest
	if torrent.InfohashV1 == hash {
		torrent.InfohashV1 = digest
	} else {
		torrent.InfohashV1 = hashDigest(torrent.InfohashV1)
	}
	torrent.InfohashV2 = hashDigest(torrent.InfohashV2)
}

func sortColumnFor(column string, hidesHash bool) string {
	switch {
	case !hidesHash:
		return column
	case column == "" || slices.Contains(hiddenSortColumns, column):
		return sortWithoutHash
	case column == sortByTracker:
		return sortByTrackerHost
	}
	return column
}

func hashOrder(rows []*qbt.Torrent, hidesHash bool) func(a, b int) int {
	if hidesHash {
		var keys []uint64
		return func(a, b int) int {
			if keys == nil {
				keys = make([]uint64, len(rows))
				for i, row := range rows {
					keys[i] = infohash.HiddenOrderKey(row.Hash)
				}
			}
			return cmp.Compare(keys[a], keys[b])
		}
	}
	return func(a, b int) int {
		return strings.Compare(rows[a].Hash, rows[b].Hash)
	}
}
