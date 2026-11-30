// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/pkg/infohash"
)

type fuzzMaindata struct {
	Rid        int                    `json:"rid"`
	FullUpdate bool                   `json:"full_update"`
	Torrents   map[string]qbt.Torrent `json:"torrents"`
}

type fuzzIndexedTorrent struct {
	name, key, v1, v2 string
}

func fuzzHex(salt string, i int, label string) string {
	sum := sha256.Sum256(fmt.Appendf(nil, "%s/%d/%s", salt, i, label))
	return hex.EncodeToString(sum[:])
}

func mixHexCase(s string, mask byte) string {
	out := []byte(s)
	for i, c := range out {
		if 'a' <= c && c <= 'f' && mask>>(i%8)&1 == 1 {
			out[i] = c - 'a' + 'A'
		}
	}
	return string(out)
}

func fuzzSnapshots(f *testing.F) func(t *testing.T, maindata fuzzMaindata) *qbt.SyncSnapshot {
	var body atomic.Pointer[[]byte]
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/app/webapiVersion":
			_, _ = io.WriteString(w, "2.11.4")
		case "/api/v2/sync/maindata":
			_, _ = w.Write(*body.Load())
		default:
			http.NotFound(w, r)
		}
	}))
	f.Cleanup(srv.Close)
	client, err := NewClientWithTimeout(1, srv.URL, "", "", "", nil, nil, false, time.Second, time.Second)
	if err != nil {
		f.Fatal(err)
	}
	f.Cleanup(client.optimisticUpdates.Close)
	var rid atomic.Int64
	return func(t *testing.T, maindata fuzzMaindata) *qbt.SyncSnapshot {
		maindata.Rid, maindata.FullUpdate = int(rid.Add(1)), true
		encoded, err := json.Marshal(maindata)
		if err != nil {
			t.Fatal(err)
		}
		body.Store(&encoded)
		if err := client.SyncOwner().Sync(t.Context()); err != nil {
			t.Fatal(err)
		}
		return client.SyncOwner().SnapshotUnchecked()
	}
}

func fuzzIndexedTorrents(kinds []byte, salt string) []fuzzIndexedTorrent {
	torrents := make([]fuzzIndexedTorrent, len(kinds))
	for i, kind := range kinds {
		v1, v2 := fuzzHex(salt, i, "v1")[:40], fuzzHex(salt, i, "v2")
		e := fuzzIndexedTorrent{name: fmt.Sprintf("torrent %d", i)}
		switch kind % 4 {
		case 0:
			e.key, e.v1 = v1, v1
		case 1:
			e.key, e.v2 = v2[:40], v2
		case 2:
			e.key, e.v1, e.v2 = v2[:40], v1, v2
		default:
			e.key, e.v1, e.v2 = v1, v1, v2
		}
		torrents[i] = e
	}
	return torrents
}

func FuzzHashIndexFindsEachTorrentByEachOfItsHashesInAnyCase(f *testing.F) {
	f.Add([]byte{0, 1, 2, 3}, "library", byte(0xff))
	f.Add([]byte{2}, "hybrid", byte(0x55))
	f.Add([]byte{3, 3}, "keyed by v1", byte(0))
	f.Add([]byte{1}, "", byte(0xaa))
	f.Add([]byte{0}, "v1", byte(0x0f))
	snapshot := fuzzSnapshots(f)
	f.Fuzz(func(t *testing.T, kinds []byte, salt string, mask byte) {
		if len(kinds) == 0 || len(kinds) > 8 {
			t.Skip()
		}
		torrents := fuzzIndexedTorrents(kinds, salt)
		maindata := fuzzMaindata{Torrents: make(map[string]qbt.Torrent, len(torrents))}
		for _, e := range torrents {
			maindata.Torrents[e.key] = qbt.Torrent{Hash: e.key, Name: e.name, InfohashV1: e.v1, InfohashV2: e.v2}
		}
		index := NewHashIndex(snapshot(t, maindata))
		lookup := func(raw string) (*qbt.Torrent, bool) {
			hash, err := infohash.Parse(mixHexCase(raw, mask))
			if err != nil {
				t.Fatalf("parse %q: %v", raw, err)
			}
			return index.Torrent(hash)
		}

		for i, e := range torrents {
			for _, raw := range []string{e.key, e.v1, e.v2} {
				if raw == "" {
					continue
				}
				if got, ok := lookup(raw); !ok || got.Name != e.name {
					t.Fatalf("hash %s (case mask %#x) of %+v found %v, %t", raw, mask, e, got, ok)
				}
			}
			if e.v2 == "" {
				continue
			}
			otherTail := e.v2[:40] + fuzzHex(salt, i, "tail")[:24]
			if got, ok := lookup(otherTail); ok {
				t.Fatalf("v2 hash %s that only shares the first 40 characters of %+v found %+v", otherTail, e, got)
			}
		}
		for _, missing := range []string{fuzzHex(salt, -1, "missing")[:40], fuzzHex(salt, -1, "missing")} {
			if got, ok := lookup(missing); ok {
				t.Fatalf("hash %s that no torrent carries found %+v", missing, got)
			}
		}
	})
}
