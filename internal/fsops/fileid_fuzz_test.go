// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package fsops

import (
	"encoding/binary"
	"testing"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/hardlink"
)

func fuzzFileID(kind uint8, raw []byte) hardlink.FileID {
	padded := make([]byte, 24)
	copy(padded, raw)
	switch kind % 4 {
	case 0:
		return hardlink.UnixFileID(binary.BigEndian.Uint64(padded[0:8]), binary.BigEndian.Uint64(padded[8:16]))
	case 1:
		return hardlink.WindowsFileID(binary.BigEndian.Uint64(padded[0:8]), [16]byte(padded[8:24]))
	case 2:
		return hardlink.RemoteFileID(raw)
	default:
		return hardlink.FileID{}
	}
}

func FuzzFileKeyOfKeysOnlyAScopedIdentity(f *testing.F) {
	f.Add(uint8(0), []byte{1, 2}, "", 0, false)
	f.Add(uint8(1), []byte{1, 2}, "", 0, true)
	f.Add(uint8(2), []byte{1, 2}, "seedbox.test", 22, false)
	f.Add(uint8(2), []byte{1, 2}, "", 22, false)
	f.Add(uint8(2), []byte{1, 2}, "seedbox.test", 22, true)
	f.Add(uint8(2), []byte{}, "seedbox.test", 22, false)
	f.Add(uint8(3), []byte{}, "", 0, false)
	f.Fuzz(func(t *testing.T, kind uint8, raw []byte, host string, port int, nilInstance bool) {
		id := fuzzFileID(kind, raw)
		instance := &models.Instance{SSHHost: host, SSHPort: port}
		if nilInstance {
			instance = nil
		}
		scoped := id.Kind() != hardlink.KindRemote || (instance != nil && instance.SSHHost != "")
		want := !id.IsZero() && scoped
		if _, ok := FileKeyOf(id, instance); ok != want {
			t.Fatalf("FileKeyOf(kind %d, instance %+v) ok = %t, want %t", id.Kind(), instance, ok, want)
		}
		if same := SameFile(id, instance, id, instance); same != want {
			t.Fatalf("SameFile of an ID with itself (kind %d, instance %+v) = %t, want %t", id.Kind(), instance, same, want)
		}
	})
}
