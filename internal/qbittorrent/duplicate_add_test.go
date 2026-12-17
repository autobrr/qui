// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

const duplicateName = "Example.Movie.2024.1080p.WEB-DL-GRP"

func hybridTorrentFile(t *testing.T) (data []byte, v2 string) {
	t.Helper()
	infoBytes, err := bencode.Marshal(&metainfo.Info{
		Name: duplicateName + ".mkv", MetaVersion: 2, PieceLength: 16384, Length: 4, Pieces: make([]byte, metainfo.HashSize),
		FileTree: metainfo.FileTree{Dir: map[string]metainfo.FileTree{
			duplicateName + ".mkv": {File: metainfo.FileTreeFile{Length: 4, PiecesRoot: strings.Repeat("a", 32)}},
		}},
	})
	require.NoError(t, err)
	var buf bytes.Buffer
	require.NoError(t, (&metainfo.MetaInfo{InfoBytes: infoBytes}).Write(&buf))
	return buf.Bytes(), metainfo.HashV2Bytes(infoBytes).HexString()
}

func TestARefusedAddNamesTheTorrentAlreadyInQBittorrent(t *testing.T) {
	t.Parallel()
	file, hash := qbtstub.NewTorrentFile(t, duplicateName, qbtstub.TorrentFile{Path: duplicateName + ".mkv", Size: 4})
	hybrid, hybridV2 := hybridTorrentFile(t)
	magnet := "magnet:?xt=urn:btih:" + hash + "&dn=" + duplicateName

	const existingName = "Example Movie (2024)"
	tests := []struct {
		name     string
		webAPI   string
		listed   qbtstub.Torrent
		late     bool
		unlist   bool
		reject   int
		drop     bool
		add      func(context.Context, *SyncManager) error
		wantName string
		refused  bool
	}{
		{
			name:     "file refused with 409",
			webAPI:   "2.15.1",
			listed:   qbtstub.Torrent{Hash: hash, Name: existingName},
			add:      addFile(file),
			wantName: existingName,
		},
		{
			name:     "file refused with Fails. on 5.1",
			webAPI:   "2.11.4",
			listed:   qbtstub.Torrent{Hash: hash, Name: existingName},
			add:      addFile(file),
			wantName: existingName,
		},
		{
			name:     "magnet link refused with 409",
			webAPI:   "2.15.1",
			listed:   qbtstub.Torrent{Hash: hash, Name: existingName},
			add:      addLink(magnet),
			wantName: existingName,
		},
		{
			name:     "hybrid file whose torrent qBittorrent lists under its v2 hash",
			webAPI:   "2.15.1",
			listed:   qbtstub.Torrent{Hash: hybridV2[:40], InfohashV2: hybridV2, Name: existingName},
			reject:   http.StatusConflict,
			add:      addFile(hybrid),
			wantName: existingName,
		},
		{
			name:     "file that another client added after the last sync of qui",
			webAPI:   "2.15.1",
			listed:   qbtstub.Torrent{Hash: hash, Name: existingName},
			late:     true,
			add:      addFile(file),
			wantName: existingName,
		},
		{
			name:    "refused file that no listed torrent matches",
			webAPI:  "2.15.1",
			listed:  qbtstub.Torrent{Hash: strings.Repeat("e", 40), Name: existingName},
			reject:  http.StatusConflict,
			add:     addFile(file),
			refused: true,
		},
		{
			name:   "file whose answer got lost after qBittorrent added it",
			webAPI: "2.15.1",
			listed: qbtstub.Torrent{Hash: hash, Name: existingName},
			unlist: true,
			drop:   true,
			add:    addFile(file),
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			stub := qbtstub.New(t, t.TempDir())
			stub.WebAPIVersion = tt.webAPI
			if !tt.late {
				stub.Add(tt.listed)
			}
			client, err := NewClientWithTimeout(1, stub.URL, "", "", "", nil, nil, false, time.Second, time.Second)
			require.NoError(t, err)
			t.Cleanup(client.optimisticUpdates.Close)
			require.NoError(t, client.SyncOwner().Sync(t.Context()))
			sm := NewSyncManager(&ClientPool{clients: map[int]*Client{1: client}}, nil)
			if tt.late {
				stub.Add(tt.listed)
			}
			if tt.unlist {
				stub.DeleteElsewhereKeepFiles(tt.listed.Hash)
			}
			if tt.drop {
				stub.DropAddAnswers = 1
			}
			stub.Reject = tt.reject

			err = tt.add(t.Context(), sm)

			require.Error(t, err)
			duplicate, isDuplicate := errors.AsType[*DuplicateTorrentError](err)
			if tt.wantName == "" {
				require.False(t, isDuplicate, "qui named a torrent for %q", err)
				require.Equal(t, tt.refused, errors.Is(err, qbt.ErrTorrentAddFailed), "the error of qBittorrent passes through: %v", err)
				return
			}
			require.True(t, isDuplicate, "qui did not name the existing torrent: %v", err)
			require.Equal(t, tt.wantName, duplicate.Existing.Name)
			require.EqualError(t, err, `Already in qBittorrent as "`+existingName+`"`)
			require.ErrorIs(t, err, qbt.ErrTorrentAddFailed)
		})
	}
}

func addFile(data []byte) func(context.Context, *SyncManager) error {
	return func(ctx context.Context, sm *SyncManager) error {
		_, err := sm.AddTorrent(ctx, 1, data, nil)
		return err
	}
}

func addLink(link string) func(context.Context, *SyncManager) error {
	return func(ctx context.Context, sm *SyncManager) error {
		_, err := sm.AddTorrentFromURL(ctx, 1, link, nil)
		return err
	}
}
