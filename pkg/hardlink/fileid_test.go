// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package hardlink

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestFileIDRoundTripsThroughBytes(t *testing.T) {
	t.Parallel()

	var identifier [16]byte
	for i := range identifier {
		identifier[i] = byte(i + 1)
	}
	tests := []struct {
		name string
		id   FileID
		kind Kind
	}{
		{"unix", UnixFileID(0x0102030405060708, 42), KindUnix},
		{"windows", WindowsFileID(7, identifier), KindWindows},
		{"remote", RemoteFileID([]byte{9, 8, 7}), KindRemote},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			b := tt.id.Bytes()
			require.Len(t, b, 25)
			require.Equal(t, byte(tt.kind), b[0])
			require.Equal(t, tt.id, FileIDFromBytes(b))
			require.False(t, tt.id.IsZero())

			h := sha256.New()
			tt.id.WriteToHash(h)
			want := sha256.Sum256(b)
			require.Equal(t, want[:], h.Sum(nil))
		})
	}
}

func TestFileIDKindsNeverCollide(t *testing.T) {
	t.Parallel()

	unix := UnixFileID(1, 2)
	var identifier [16]byte
	identifier[7] = 2
	windows := WindowsFileID(1, identifier)
	remote := RemoteFileID(unix.Bytes()[1:])

	require.Equal(t, unix.Bytes()[1:], windows.Bytes()[1:])
	require.Equal(t, unix.Bytes()[1:], remote.Bytes()[1:])
	require.NotEqual(t, unix, windows)
	require.NotEqual(t, unix, remote)
	require.True(t, unix.Less(windows))
	require.True(t, windows.Less(remote))
	require.True(t, UnixFileID(1, 1).Less(unix))
	require.False(t, unix.Less(unix))
}

func TestFileIDZero(t *testing.T) {
	t.Parallel()

	require.True(t, (FileID{}).IsZero())
	require.True(t, RemoteFileID(nil).IsZero())
	require.True(t, RemoteFileID(make([]byte, 25)).IsZero(), "input longer than 24 bytes is not cut to a shorter identity")
	require.True(t, FileIDFromBytes([]byte{1, 2, 3}).IsZero(), "a pre-tag row decodes to no identity")
	require.True(t, FileIDFromBytes(make([]byte, 16)).IsZero(), "a pre-tag unix row decodes to no identity")
	require.False(t, UnixFileID(0, 0).IsZero(), "a real dev 0 ino 0 is still an identity")
}

func fuzzFileID(kind uint8, a uint64, raw []byte) FileID {
	var identifier [16]byte
	copy(identifier[:], raw)
	switch kind % 4 {
	case 0:
		return UnixFileID(a, binary.BigEndian.Uint64(identifier[:8]))
	case 1:
		return WindowsFileID(a, identifier)
	case 2:
		return RemoteFileID(raw)
	default:
		return FileIDFromBytes(raw)
	}
}

func FuzzFileIDBytesAreAnInjectiveSortKey(f *testing.F) {
	f.Add(uint8(0), uint64(1), []byte{0, 0, 0, 0, 0, 0, 0, 2}, uint8(1), uint64(1), []byte{0, 0, 0, 0, 0, 0, 0, 2})
	f.Add(uint8(2), uint64(0), []byte{9}, uint8(2), uint64(0), []byte{9, 0})
	f.Add(uint8(3), uint64(0), make([]byte, 25), uint8(0), uint64(0), []byte{})
	f.Add(uint8(3), uint64(0), append([]byte{7}, make([]byte, 24)...), uint8(1), uint64(0), []byte{})
	f.Fuzz(func(t *testing.T, kindA uint8, numA uint64, rawA []byte, kindB uint8, numB uint64, rawB []byte) {
		a, b := fuzzFileID(kindA, numA, rawA), fuzzFileID(kindB, numB, rawB)
		for _, id := range []FileID{a, b} {
			require.Equal(t, id, FileIDFromBytes(id.Bytes()))
			h := sha256.New()
			id.WriteToHash(h)
			want := sha256.Sum256(id.Bytes())
			require.Equal(t, want[:], h.Sum(nil))
		}
		order := bytes.Compare(a.Bytes(), b.Bytes())
		require.Equal(t, order == 0, a == b)
		require.Equal(t, order < 0, a.Less(b))
		require.Equal(t, order > 0, b.Less(a))
	})
}
