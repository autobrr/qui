// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestAnOperationAnswerListsTorrentsInTheOrderOfTheirStandIns(t *testing.T) {
	s := testStandIns(1)
	hashes := make([]string, 8)
	for i := range hashes {
		hashes[i] = strings.Repeat(string("0123456789abcdef"[2*i]), 40)
	}
	byStandIn := slices.Clone(hashes)
	slices.SortFunc(byStandIn, func(a, b string) int { return strings.Compare(standInOf(t, s, a), standInOf(t, s, b)) })
	require.NotEqual(t, hashes, byStandIn, "the order of the stand-ins is not the order of the hashes")
	fromTheEnd := slices.Clone(hashes)
	slices.Reverse(fromTheEnd)

	hidden := func(hashes ...string) []string {
		standIns := make([]string, len(hashes))
		for i, hash := range hashes {
			standIns[i] = `"` + standInOf(t, s, hash) + `"`
		}
		return standIns
	}
	rows := func(hashes []string, row func(string) string) string {
		items := make([]string, len(hashes))
		for i, hash := range hashes {
			items[i] = row(hash)
		}
		return "[" + strings.Join(items, ",") + "]"
	}
	asText := func(hash string) string { return `"` + hash + `"` }
	asRow := func(hash string) string { return `{"name":"T` + hash[:1] + `","torrent":{"hash":"` + hash + `"}}` }
	asMember := func(hash string) string { return `"` + hash + `":{"size":` + string(hash[0]%10+'0') + `}` }
	answer := func(t *testing.T, raw string) string {
		t.Helper()
		ordered, err := s.inStandInOrder([]byte(raw))
		require.NoError(t, err)
		return s.hideText(string(ordered))
	}

	for name, row := range map[string]func(string) string{"a list of hashes": asText, "a list of rows": asRow} {
		t.Run(name, func(t *testing.T) {
			want := answer(t, rows(byStandIn, row))
			require.JSONEq(t, want, s.hideText(rows(byStandIn, row)), "rows in the order of their stand-ins stay as they are")
			require.Equal(t, want, answer(t, rows(hashes, row)))
			require.Equal(t, want, answer(t, rows(fromTheEnd, row)))
		})
	}

	t.Run("an object with a member for each hash", func(t *testing.T) {
		object := func(hashes []string) string {
			return strings.Replace(rows(hashes, asMember), "[", "{", 1)[:len(rows(hashes, asMember))-1] + "}"
		}
		want := answer(t, object(byStandIn))
		require.Equal(t, want, s.hideText(object(byStandIn)))
		require.Equal(t, want, answer(t, object(hashes)))
		require.Equal(t, want, answer(t, object(fromTheEnd)))
	})

	t.Run("each list inside a row and around it", func(t *testing.T) {
		grouped := func(hashes []string) string {
			return `{"groups":[{"title":"b","torrents":` + rows(hashes[:4], asRow) + `},{"title":"a","torrents":` + rows(hashes[4:], asRow) + `}]}`
		}
		require.Equal(t, answer(t, grouped(hashes)), answer(t, grouped(slices.Concat(fromTheEnd[4:], fromTheEnd[:4]))))
	})

	t.Run("an item with no torrent keeps its place", func(t *testing.T) {
		pair := hidden(byStandIn[0], byStandIn[1])
		require.Equal(t, `["first",`+pair[0]+`,{"note":"x"},`+pair[1]+`,null,3]`, answer(t, `["first","`+byStandIn[1]+`",{"note":"x"},"`+byStandIn[0]+`",null,3]`))
	})

	t.Run("the rows of one torrent keep their order", func(t *testing.T) {
		files := `[{"hash":"` + hashes[0] + `","file":2},{"hash":"` + hashes[0] + `","file":1},{"hash":"` + hashes[0] + `","file":3}]`
		require.Equal(t, s.hideText(files), answer(t, files))
	})

	t.Run("an answer with no torrent stays as it is", func(t *testing.T) {
		for _, raw := range []string{`null`, `"text"`, `[3,1,2]`, `{"b":[{"name":"z"},{"name":"a"}],"a":{"z":1,"y":2}}`, `[]`, `{}`} {
			require.Equal(t, raw, answer(t, raw))
		}
	})

	t.Run("each Operation that keeps its order is in the catalog", func(t *testing.T) {
		for _, key := range orderedOperations {
			op, err := operationCatalog().find(key)
			require.NoError(t, err)
			require.Equal(t, ReachGeneral, op.entry.Reach, key)
		}
	})
}

func TestALogLineListsTorrentsInTheOrderOfTheirStandIns(t *testing.T) {
	s := testStandIns(1)
	low, high := standInOf(t, s, strings.Repeat("1", 40)), standInOf(t, s, strings.Repeat("e", 40))
	if low > high {
		low, high = high, low
	}
	line := func(first, second string) string {
		return `{"level":"debug","hashes":["` + first + `","` + second + `"],"count":2,"message":"tagged"}` + "\n"
	}
	require.Equal(t, line(low, high), lineInStandInOrder(line(high, low)))
	require.Equal(t, line(low, high), lineInStandInOrder(line(low, high)))

	for _, kept := range []string{
		`{"level":"debug","hash":"` + high + `","message":"one hash"}` + "\n",
		`tagged ` + high + ` and ` + low + "\n",
		`{"hashes":["` + high + `","` + low + `"]} and more text` + "\n",
		`{"hashes":["` + high + `","` + low + `"`,
	} {
		require.Equal(t, kept, lineInStandInOrder(kept))
	}
}
