// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/automations"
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
