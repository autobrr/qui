// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"cmp"
	"fmt"
	"slices"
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
	unreadEnvFields   = []string{"Hash", "InfohashV1", "InfohashV2", "Comment", "MagnetURI", "$env"}
	hiddenSortColumns = []string{"hash", "infohash_v1", "infohash_v2", "comment", "magnet_uri"}
)

type hiddenReads struct {
	unread string
}

func (v *hiddenReads) Visit(node *ast.Node) {
	if n, isField := (*node).(*ast.IdentifierNode); isField && slices.Contains(unreadEnvFields, n.Value) {
		v.unread = n.Value
	}
}

func (sm *SyncManager) compileExprFor(expression string, hidesHash bool) (*vm.Program, error) {
	if !hidesHash {
		return sm.compileExpr(expression)
	}
	if program, ok := sm.hashlessExprCache.Get(expression); ok {
		return program, nil
	}
	var reads hiddenReads
	program, err := expr.Compile(expression, expr.Env(qbt.Torrent{}), expr.AsBool(), expr.Patch(&reads))
	if err != nil {
		return nil, err
	}
	if reads.unread != "" {
		return nil, fmt.Errorf("this filter reads %s, and a reader with no Audience, such as an MCP client, gets no info hash, no torrent comment and no magnet link; "+
			"to find a torrent by its hash, search for the whole hash", reads.unread)
	}
	if !sm.hashlessExprCache.Set(expression, program, 5*time.Minute) {
		log.Warn().Str("expr", expression).Msg("Failed to cache expression")
	}
	return program, nil
}

func hideHashAndComment(torrent *qbt.Torrent) {
	torrent.Hash, torrent.InfohashV1, torrent.InfohashV2 = "", "", ""
	torrent.Comment, torrent.MagnetURI = "", ""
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
