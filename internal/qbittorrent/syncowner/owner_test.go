// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package syncowner_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent/syncowner"
	"github.com/autobrr/qui/internal/testutil"
)

func TestOwner_WriteToSnapshotTorrentFailsNextSyncWithHash(t *testing.T) {
	const hash = "aaaa000000000000000000000000000000000001"
	qbtClient := qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid"}).WithHTTPClient(&http.Client{
		Transport: testutil.RoundTripFunc(func(r *http.Request) (*http.Response, error) {
			rec := httptest.NewRecorder()
			if r.URL.Path != "/api/v2/sync/maindata" {
				rec.WriteHeader(http.StatusNotFound)
				return rec.Result(), nil
			}
			if r.URL.Query().Get("rid") == "0" {
				_, _ = fmt.Fprintf(rec, `{"rid":1,"full_update":true,"torrents":{%q:{"name":"Quiet.Harbor.2024.1080p.WEB-DL-GRP","added_on":1}}}`, hash)
			} else {
				_, _ = rec.WriteString(`{"rid":2}`)
			}
			return rec.Result(), nil
		}),
	})
	owner := syncowner.New(qbtClient, qbt.DefaultSyncOptions())
	require.NoError(t, owner.Sync(t.Context()))

	torrent, ok := owner.SnapshotUnchecked().Torrent(hash)
	require.True(t, ok)
	torrent.Name = "changed by a reader"

	var recovered any
	func() {
		defer func() { recovered = recover() }()
		_ = owner.Sync(t.Context())
	}()
	require.NotNil(t, recovered, "the sync after a write to a shared torrent must fail")
	require.Contains(t, fmt.Sprint(recovered), hash)
}

func TestOwner_NoMethodPassesTheLibrarySyncObject(t *testing.T) {
	owner := reflect.TypeFor[*syncowner.Owner]()
	for method := range owner.Methods() {
		if carriesLibrarySync(method.Type, map[reflect.Type]bool{}) {
			t.Errorf("Owner.%s passes the sync object of go-qbittorrent: %s", method.Name, method.Type)
		}
	}
}

func TestCarriesLibrarySync(t *testing.T) {
	type exported struct{ Sync *qbt.SyncManager }

	for typ, want := range map[reflect.Type]bool{
		reflect.TypeFor[qbt.SyncManager]():                true,
		reflect.TypeFor[*qbt.SyncManager]():               true,
		reflect.TypeFor[[]*qbt.SyncManager]():             true,
		reflect.TypeFor[map[string]qbt.SyncManager]():     true,
		reflect.TypeFor[chan *qbt.SyncManager]():          true,
		reflect.TypeFor[func(func(*qbt.SyncManager))]():   true,
		reflect.TypeFor[func() []exported]():              true,
		reflect.TypeFor[syncowner.Owner]():                false,
		reflect.TypeFor[func(string) *qbt.SyncSnapshot](): false,
	} {
		require.Equal(t, want, carriesLibrarySync(typ, map[reflect.Type]bool{}), typ.String())
	}
}

func carriesLibrarySync(typ reflect.Type, seen map[reflect.Type]bool) bool {
	if typ == reflect.TypeFor[qbt.SyncManager]() {
		return true
	}
	if seen[typ] {
		return false
	}
	seen[typ] = true

	var parts []reflect.Type
	switch typ.Kind() {
	case reflect.Pointer, reflect.Slice, reflect.Array, reflect.Chan:
		parts = []reflect.Type{typ.Elem()}
	case reflect.Map:
		parts = []reflect.Type{typ.Key(), typ.Elem()}
	case reflect.Func:
		parts = slices.AppendSeq(slices.Collect(typ.Ins()), typ.Outs())
	case reflect.Struct:
		for field := range typ.Fields() {
			if field.IsExported() {
				parts = append(parts, field.Type)
			}
		}
	default:
	}
	return slices.ContainsFunc(parts, func(part reflect.Type) bool { return carriesLibrarySync(part, seen) })
}

func TestOwner_NamesTheSnapshotOfASyncThatLeftOutATorrent(t *testing.T) {
	const old, added = "aaaa000000000000000000000000000000000001", "bbbb000000000000000000000000000000000002"
	var rids []string
	var leftOut []string
	qbtClient := qbt.NewClient(qbt.Config{Host: "http://qbt.example.invalid"}).WithHTTPClient(&http.Client{
		Transport: testutil.RoundTripFunc(func(r *http.Request) (*http.Response, error) {
			rec := httptest.NewRecorder()
			if r.URL.Path != "/api/v2/sync/maindata" {
				rec.WriteHeader(http.StatusNotFound)
				return rec.Result(), nil
			}
			rid := r.URL.Query().Get("rid")
			rids = append(rids, rid)
			switch {
			case rid == "0" && len(rids) > 1:
				_, _ = fmt.Fprintf(rec, `{"rid":3,"full_update":true,"torrents":{%q:{"name":"Quiet.Harbor.2024.1080p.WEB-DL-GRP","added_on":1},%q:{"name":"Quiet.Harbor.2024.1080p.WEB-DL-OTHER","added_on":2}}}`, old, added)
			case rid == "0":
				_, _ = fmt.Fprintf(rec, `{"rid":1,"full_update":true,"torrents":{%q:{"name":"Quiet.Harbor.2024.1080p.WEB-DL-GRP","added_on":1}}}`, old)
			default:
				_, _ = fmt.Fprintf(rec, `{"rid":2,"torrents":{%q:{"progress":1}}}`, added)
			}
			return rec.Result(), nil
		}),
	})
	options := qbt.DefaultSyncOptions()
	options.OnTorrentsLeftOut = func(hashes []string) { leftOut = append(leftOut, hashes...) }
	owner := syncowner.New(qbtClient, options)
	require.NoError(t, owner.Sync(t.Context()))
	require.False(t, owner.LeftOutTorrents(owner.SnapshotUnchecked()), "a full update")

	require.NoError(t, owner.SyncNext(t.Context()))
	partial := owner.SnapshotUnchecked()
	_, listed := partial.Torrent(added)
	require.False(t, listed)
	require.True(t, owner.LeftOutTorrents(partial), "the change-only update left the new torrent out")
	require.Equal(t, []string{added}, leftOut, "the callback of the caller still runs")

	require.NoError(t, owner.Sync(t.Context()))
	require.False(t, owner.LeftOutTorrents(owner.SnapshotUnchecked()), "the full update after it")
	require.True(t, owner.LeftOutTorrents(partial))
	require.Equal(t, []string{"0", "1", "0"}, rids, "the fresh read sends one request")
}
