// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/automations"
	"github.com/autobrr/qui/internal/services/transferhistory"
	"github.com/autobrr/qui/pkg/infohash"
)

const tiedRule = `{"name":"draft","trackerPattern":"*","conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["seen"],"mode":"add",` +
	`"condition":{"field":"SIZE","operator":"GREATER_THAN","value":"0"}}}}`

type previewedHash struct {
	Hash string `json:"hash"`
}

type previewedHashes struct {
	Torrents []previewedHash `json:"torrents"`
	Examples []previewedHash `json:"examples"`
}

func (p previewedHashes) hashes() []string {
	rows := slices.Concat(p.Torrents, p.Examples)
	hashes := make([]string, len(rows))
	for i, torrent := range rows {
		hashes[i] = torrent.Hash
	}
	return hashes
}

func TestMCPRulePreviewBreaksATieInAnOrderThatIsNotTheHashOrder(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0", func(deps *Dependencies) {
		deps.AutomationService = automations.NewService(automations.Config{ApplyTimeout: automations.DefaultConfig().ApplyTimeout}, deps.InstanceStore, deps.AutomationStore,
			deps.AutomationActivityStore, deps.TrackerCustomizationStore, deps.SyncManager, nil, nil, nil, deps.BackendPool)
	})
	key := rig.key(t, models.AllPermissions()...)
	session := rig.mcpClient(t, key)
	inHashOrder := []string{listHashTV1, listHashTV2, listHashTV3, listHashMovie, listHashOther}
	require.True(t, slices.IsSorted(inHashOrder))

	status, body := rig.sendBody(t, http.MethodPost, "/api/instances/1/automations/preview", key, nil, tiedRule)
	require.Equal(t, http.StatusOK, status, body)
	var forTheUser previewedHashes
	require.NoError(t, json.Unmarshal([]byte(body), &forTheUser))
	require.Equal(t, inHashOrder, forTheUser.hashes(), "the user's preview keeps the order of a run")

	inHiddenOrder := slices.SortedFunc(slices.Values(inHashOrder), infohash.CompareHidden)
	forTheClient := structured[previewedHashes](t, callTool(t, session, "preview_automation", `{"instance_id":1,"rule":`+tiedRule+`}`))
	require.Equal(t, standInsFor(t, session, inHiddenOrder...), forTheClient.hashes())

	first := structured[previewedHashes](t, callTool(t, session, "preview_automation", `{"instance_id":1,"limit":1,"rule":`+tiedRule+`}`))
	require.Equal(t, standInsFor(t, session, inHiddenOrder[0]), first.hashes(), "a page of one gives no torrent by its place in the hash order")
}

func TestMCPOperationAnswerListsTorrentsInTheOrderOfTheirStandIns(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	session := rig.mcpClient(t, rig.key(t, models.AllPermissions()...))
	for _, sort := range []string{"name", "size", "added_on"} {
		for _, order := range []string{"asc", "desc"} {
			answer := structured[struct {
				Answer struct {
					Values []string `json:"values"`
				} `json:"answer"`
			}](t, callTool(t, session, "read_operation",
				`{"operation":"POST /instances/{instanceID}/torrents/field","path":{"instanceID":1},"body":{"field":"hash","sort":"`+sort+`","order":"`+order+`"}}`))
			require.Len(t, answer.Answer.Values, 5)
			require.True(t, slices.IsSorted(answer.Answer.Values), "sorted by %s %s: %v", sort, order, answer.Answer.Values)
		}
	}
}

func TestMCPTransferHistoryLimitKeepsNoTorrentByItsPlaceInTheHashOrder(t *testing.T) {
	rig := newTorrentListRig(t, "2.16.0")
	key := rig.key(t, models.AllPermissions()...)
	session := rig.mcpClient(t, key)
	inHashOrder := []string{listHashTV1, listHashTV2, listHashTV3, listHashMovie, listHashOther}
	reading := func(at time.Time, uploaded int64) transferhistory.Reading {
		read := transferhistory.Reading{InstanceID: 1, Time: at}
		for _, hash := range inHashOrder {
			read.Torrents = append(read.Torrents, transferhistory.Torrent{
				Hash: hash, Name: "T" + hash[:1], TrackerDomains: []string{"one.example.invalid"}, Size: 1000, Uploaded: uploaded, AddedAt: at.Add(-time.Hour),
			})
		}
		return read
	}
	rig.deps.TransferHistory.Record(reading(time.Now().Add(-10*time.Minute), 0))
	rig.deps.TransferHistory.Record(reading(time.Now().Add(-5*time.Minute), 300))

	type rows struct {
		Rows []struct {
			Group string `json:"group"`
		} `json:"rows"`
	}
	status, body := rig.send(t, http.MethodGet, "/api/instances/1/transfer-history?groupBy=torrent&bucket=total&limit=1", key, nil)
	require.Equal(t, http.StatusOK, status, body)
	var forTheUser rows
	require.NoError(t, json.Unmarshal([]byte(body), &forTheUser))
	require.Len(t, forTheUser.Rows, 1)
	require.Equal(t, inHashOrder[0], forTheUser.Rows[0].Group, "the user's list keeps the torrent with the lowest hash")

	forTheClient := structured[struct {
		Answer rows `json:"answer"`
	}](t, callTool(t, session, "read_operation",
		`{"operation":"GET /instances/{instanceID}/transfer-history","path":{"instanceID":1},"query":{"groupBy":"torrent","bucket":"total","limit":"1"}}`)).Answer
	require.Len(t, forTheClient.Rows, 1)
	require.Equal(t, standInFor(t, session, slices.MinFunc(inHashOrder, infohash.CompareHidden)), forTheClient.Rows[0].Group)
}
