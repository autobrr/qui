// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package sharedextents

import (
	"encoding/binary"
	"math"
	"slices"
	"testing"
)

func clusterMask(ranges []clusterRange) uint8 {
	var mask uint8
	for _, r := range ranges {
		for c := r.start; c < r.end; c++ {
			mask |= 1 << c
		}
	}
	return mask
}

func requireMergedForm(t *testing.T, input, merged []clusterRange) {
	t.Helper()
	for i, r := range merged {
		if r.start < 0 || r.start >= r.end {
			t.Fatalf("merge of %v holds the empty or negative range %v", input, r)
		}
		if i > 0 && r.start <= merged[i-1].end {
			t.Fatalf("merge of %v leaves %v touching %v", input, merged[i-1], r)
		}
	}
	for _, r := range input {
		if !slices.ContainsFunc(merged, func(m clusterRange) bool { return m.start <= r.start && r.end <= m.end }) {
			t.Fatalf("merge of %v lost %v: %v", input, r, merged)
		}
	}
}

func smallClusterRangeLists(limit int64, maxLen int) [][]clusterRange {
	var ranges []clusterRange
	for start := range limit {
		for end := start + 1; end <= limit; end++ {
			ranges = append(ranges, clusterRange{start: start, end: end})
		}
	}
	total, level := 1, 1
	for range maxLen {
		level *= len(ranges)
		total += level
	}
	lists := make([][]clusterRange, 1, total)
	frontier := [][]clusterRange{nil}
	for range maxLen {
		grown := make([][]clusterRange, 0, len(frontier)*len(ranges))
		for _, list := range frontier {
			for _, r := range ranges {
				grown = append(grown, append(slices.Clone(list), r))
			}
		}
		lists = append(lists, grown...)
		frontier = grown
	}
	return lists
}

func TestMergeClusterRangesExhaustive(t *testing.T) {
	for _, list := range smallClusterRangeLists(8, 3) {
		merged := mergeClusterRanges(slices.Clone(list))
		requireMergedForm(t, list, merged)
		if clusterMask(merged) != clusterMask(list) {
			t.Fatalf("merge of %v covers other clusters: %v", list, merged)
		}
	}
}

func TestClusterRangesIntersectExhaustive(t *testing.T) {
	lists := smallClusterRangeLists(8, 2)
	for _, left := range lists {
		for _, right := range lists {
			want := clusterMask(left)&clusterMask(right) != 0
			if got := clusterRangesIntersect(slices.Clone(left), slices.Clone(right)); got != want {
				t.Fatalf("clusterRangesIntersect(%v, %v) = %v, want %v", left, right, got, want)
			}
		}
	}
}

func decodeClusterRanges(data []byte) []clusterRange {
	var ranges []clusterRange
	for len(data) >= 16 {
		start := int64(binary.LittleEndian.Uint64(data[:8]) % math.MaxInt64)
		length := int64(binary.LittleEndian.Uint64(data[8:16])>>1)%(math.MaxInt64-start) + 1
		ranges = append(ranges, clusterRange{start: start, end: start + length})
		data = data[16:]
	}
	return ranges
}

func FuzzClusterRangesIntersectMatchesPairwise(f *testing.F) {
	f.Add([]byte{}, []byte{})
	f.Add(
		binary.LittleEndian.AppendUint64(binary.LittleEndian.AppendUint64(nil, 200), 16),
		binary.LittleEndian.AppendUint64(binary.LittleEndian.AppendUint64(nil, 214), 4),
	)
	f.Add(
		binary.LittleEndian.AppendUint64(binary.LittleEndian.AppendUint64(nil, math.MaxUint64), math.MaxUint64),
		binary.LittleEndian.AppendUint64(binary.LittleEndian.AppendUint64(nil, math.MaxUint64-2), 2),
	)
	f.Fuzz(func(t *testing.T, leftData, rightData []byte) {
		left, right := decodeClusterRanges(leftData), decodeClusterRanges(rightData)
		want := false
		for _, a := range left {
			for _, b := range right {
				want = want || max(a.start, b.start) < min(a.end, b.end)
			}
		}
		requireMergedForm(t, left, mergeClusterRanges(slices.Clone(left)))
		if got := clusterRangesIntersect(slices.Clone(left), slices.Clone(right)); got != want {
			t.Fatalf("clusterRangesIntersect(%v, %v) = %v, want %v", left, right, got, want)
		}
	})
}

func FuzzParseRetrievalPointers(f *testing.F) {
	f.Add(retrievalPointersBuffer(0, rawExtent{nextVCN: 2, lcn: -1}, rawExtent{nextVCN: 5, lcn: 100}))
	f.Add(retrievalPointersBuffer(20, rawExtent{nextVCN: 24, lcn: 1000}, rawExtent{nextVCN: 30, lcn: 1002}))
	f.Add(retrievalPointersBuffer(0, rawExtent{nextVCN: math.MaxInt64, lcn: 1}))
	f.Add(retrievalPointersBuffer(5, rawExtent{nextVCN: 5, lcn: 10}))
	f.Fuzz(func(t *testing.T, data []byte) {
		ranges, next, err := parseRetrievalPointers(data)
		if err != nil {
			return
		}
		startVCN := int64(binary.LittleEndian.Uint64(data[8:16]))
		if next < startVCN {
			t.Fatalf("next VCN %d is before the starting VCN %d", next, startVCN)
		}
		if uint64(len(ranges)) > uint64(binary.LittleEndian.Uint32(data[:4])) {
			t.Fatalf("%d ranges from %d extents", len(ranges), binary.LittleEndian.Uint32(data[:4]))
		}
		var clusters uint64
		for _, r := range ranges {
			if r.start < 0 || r.start >= r.end {
				t.Fatalf("parsed the empty or negative range %v", r)
			}
			clusters += uint64(r.end - r.start)
		}
		if clusters > uint64(next-startVCN) {
			t.Fatalf("%d clusters from the VCN span %d to %d", clusters, startVCN, next)
		}
	})
}

func FuzzCollectAllocationRanges(f *testing.F) {
	f.Add([]byte{2, 0, 1, 2, 10, 2, 1, 3, 20})
	f.Add([]byte{3, 0, 2, 1, 5, 1, 7, 4, 1, 3, 6, 0, 0})
	f.Add([]byte{2, 4, 1, 1, 9, 2, 1, 1, 9})
	f.Add([]byte{2, 0, 1, 2, 10, 255})
	f.Fuzz(func(t *testing.T, data []byte) {
		next := func() byte {
			if len(data) == 0 {
				return 0
			}
			b := data[0]
			data = data[1:]
			return b
		}
		chunks := make([][]byte, 1+int(next()%4))
		for i := range chunks {
			header := next()
			if header == 255 {
				continue
			}
			vcn := int64(header)
			extents := make([]rawExtent, int(next()%4))
			for j := range extents {
				vcn += int64(next() % 4)
				extents[j] = rawExtent{nextVCN: vcn, lcn: int64(int8(next()))}
			}
			chunks[i] = retrievalPointersBuffer(int64(header), extents...)
		}

		var starts []int64
		ranges, err := collectAllocationRanges(func(startVCN int64) ([]byte, bool, error) {
			if len(starts) == len(chunks) {
				t.Fatalf("query called again after the last chunk, at VCN %d", startVCN)
			}
			if len(starts) > 0 && startVCN <= starts[len(starts)-1] {
				t.Fatalf("query asked for VCN %d after %d", startVCN, starts[len(starts)-1])
			}
			starts = append(starts, startVCN)
			return chunks[len(starts)-1], len(starts) < len(chunks), nil
		})
		if err != nil {
			return
		}
		var want []clusterRange
		for _, chunk := range chunks[:len(starts)] {
			if len(chunk) == 0 {
				continue
			}
			parsed, _, err := parseRetrievalPointers(chunk)
			if err != nil {
				t.Fatalf("collect accepted a chunk that does not parse: %v", err)
			}
			want = append(want, parsed...)
		}
		requireMergedForm(t, want, ranges)
		if !slices.Equal(ranges, mergeClusterRanges(want)) {
			t.Fatalf("collect returned %v, want %v", ranges, mergeClusterRanges(want))
		}
	})
}
