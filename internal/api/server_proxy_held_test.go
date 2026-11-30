// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestTheClientProxyRefusesAMoveOfATorrentThatATransferHolds(t *testing.T) {
	rig := newPermissionRig(t)
	held := strings.Repeat("a", 40)
	stub := qbtstub.New(t, t.TempDir())
	stub.Add(qbtstub.Torrent{Hash: held, Name: "Example.Show.S01.1080p.WEB-DL-GRP"})
	instance, err := rig.deps.InstanceStore.Create(t.Context(), "seedbox", stub.URL, "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	require.NoError(t, rig.deps.Transfers.Create(t.Context(), &transfer.Record{
		Kind: transfer.KindTransfer, State: transfer.StateWaiting, StartedBy: transfer.StartedByUser,
		SourceInstanceID: instance.ID, TargetInstanceID: instance.ID + 1,
		Members: []transfer.Member{{Hash: labelHash(t, "a"), SourceSavePath: "/data", TargetInstanceID: instance.ID + 1}},
	}))
	key, _, err := rig.deps.ClientAPIKeyStore.Create(t.Context(), "sonarr", instance.ID)
	require.NoError(t, err)

	form := url.Values{"hashes": {held}, "location": {"/elsewhere"}}.Encode()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, rig.url+"/proxy/"+key+"/api/v2/torrents/setLocation", strings.NewReader(form))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	require.NoError(t, err)

	require.Equal(t, http.StatusConflict, res.StatusCode, string(body))
	require.Equal(t, "a Transfer holds this torrent\n", string(body))
	require.Zero(t, stub.Calls("torrents/setLocation"))
}
