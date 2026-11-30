// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package hardlink

import (
	"bytes"
	"testing"
)

func FuzzRemoteFileIDNeverMergesTwoIdentities(f *testing.F) {
	long := bytes.Repeat([]byte{7}, fileIDRawLen+1)
	longOther := bytes.Clone(long)
	longOther[fileIDRawLen] = 8
	f.Add(long, longOther)
	f.Add([]byte{1, 2, 3}, []byte{1, 2, 4})
	f.Add([]byte{}, []byte{0})
	f.Add(bytes.Repeat([]byte{1}, fileIDRawLen), bytes.Repeat([]byte{2}, fileIDRawLen))
	f.Fuzz(func(t *testing.T, a, b []byte) {
		for _, raw := range [][]byte{a, b} {
			wantZero := len(raw) == 0 || len(raw) > fileIDRawLen
			if got := RemoteFileID(raw).IsZero(); got != wantZero {
				t.Fatalf("RemoteFileID of %d bytes is zero: %t, want %t", len(raw), got, wantZero)
			}
		}
		if len(a) != len(b) || bytes.Equal(a, b) {
			return
		}
		idA, idB := RemoteFileID(a), RemoteFileID(b)
		if idA == idB && !idA.IsZero() {
			t.Fatalf("different identities %x and %x give one file ID", a, b)
		}
	})
}
