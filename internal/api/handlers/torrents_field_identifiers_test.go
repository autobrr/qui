// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"
)

const (
	legacyID   = "1111111111111111111111111111111111111111"
	plainV1    = "2222222222222222222222222222222222222222"
	hybridV1   = "3333333333333333333333333333333333333333"
	hybridID   = "abcdef0123456789abcdef0123456789abcdef01"
	hybridV2   = hybridID + "abcdef0123456789abcdef01"
	pureV2ID   = "fedcba9876543210fedcba9876543210fedcba98"
	pureV2Full = pureV2ID + "fedcba9876543210fedcba98"
)

func identifierTorrents() []qbt.Torrent {
	return []qbt.Torrent{
		{Name: "A legacy", Hash: legacyID},
		{Name: "B v1", Hash: plainV1, InfohashV1: plainV1},
		{Name: "C hybrid", Hash: hybridID, InfohashV1: strings.ToUpper(hybridV1), InfohashV2: strings.ToUpper(hybridV2)},
		{Name: "D v2", Hash: pureV2ID, InfohashV2: pureV2Full},
	}
}

func requestTorrentField(t *testing.T, handler *TorrentsHandler, instanceID int, body map[string]any) (code int, response string) {
	t.Helper()
	rec := httptest.NewRecorder()
	handler.GetTorrentField(rec, newTorrentFieldRequest(t, instanceID, body))
	return rec.Code, rec.Body.String()
}

func fieldBody(skipped int, values ...string) string {
	quoted := make([]string, len(values))
	for i, value := range values {
		quoted[i] = `"` + value + `"`
	}
	return fmt.Sprintf(`{"values":[%s],"total":%d,"skipped":%d}`, strings.Join(quoted, ","), len(values), skipped)
}

func TestGetTorrentField_EachIdentifierReturnsOnlyItsOwnValue(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{"alpha": identifierTorrents()})
	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	alpha := instanceIDs["alpha"]
	hashes := []string{legacyID, plainV1, hybridID, pureV2ID}
	targets := make([]map[string]any, len(hashes))
	for i, hash := range hashes {
		targets[i] = map[string]any{"instanceId": alpha, "hash": hash}
	}

	for name, scope := range map[string]struct {
		instanceID int
		body       map[string]any
	}{
		"select all":         {alpha, map[string]any{"selectAll": true, "sort": "name", "order": "asc"}},
		"explicit hashes":    {alpha, map[string]any{"hashes": hashes}},
		"unified select all": {allInstancesID, map[string]any{"selectAll": true, "sort": "name", "order": "asc"}},
		"unified targets":    {allInstancesID, map[string]any{"targets": targets}},
	} {
		for field, want := range map[string]string{
			"infohash_v1":    fieldBody(1, legacyID, plainV1, hybridV1),
			"infohash_v2":    fieldBody(2, hybridV2, pureV2Full),
			"qbittorrent_id": fieldBody(0, legacyID, plainV1, hybridID, pureV2ID),
			"hash": fmt.Sprintf(`{"values":[%q,%q,%q,%q],"total":4}`,
				legacyID, plainV1, hybridV1, strings.ToUpper(pureV2ID)),
		} {
			t.Run(name+" "+field, func(t *testing.T) {
				body := map[string]any{"field": field}
				for key, value := range scope.body {
					body[key] = value
				}
				code, got := requestTorrentField(t, handler, scope.instanceID, body)
				require.Equal(t, http.StatusOK, code, got)
				require.JSONEq(t, want, got)
			})
		}
	}
}

func TestGetTorrentField_CountsOnlyTorrentsThatStillExist(t *testing.T) {
	t.Parallel()

	selected := make([]string, 100)
	torrents := make([]qbt.Torrent, 95)
	for i := range selected {
		selected[i] = fmt.Sprintf("%040x", i+1)
	}
	for i := range torrents {
		torrents[i] = qbt.Torrent{Name: selected[i], Hash: selected[i]}
		if i < 40 {
			torrents[i].InfohashV2 = selected[i] + strings.Repeat("a", 24)
		}
	}
	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{"alpha": torrents})
	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	want := make([]string, 40)
	for i := range want {
		want[i] = torrents[i].InfohashV2
	}

	for name, body := range map[string]map[string]any{
		"explicit hashes": {"field": "infohash_v2", "hashes": selected},
		"select all":      {"field": "infohash_v2", "selectAll": true, "sort": "name", "order": "asc"},
	} {
		t.Run(name, func(t *testing.T) {
			code, got := requestTorrentField(t, handler, instanceIDs["alpha"], body)
			require.Equal(t, http.StatusOK, code, got)
			require.JSONEq(t, fieldBody(55, want...), got)
		})
	}
}

func TestGetTorrentField_IdentifiersKeepCopiesAndDropExclusions(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{
		"alpha": identifierTorrents(), "beta": identifierTorrents(),
	})
	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	alpha, beta := instanceIDs["alpha"], instanceIDs["beta"]

	for name, tc := range map[string]struct {
		body map[string]any
		want string
	}{
		"the same torrent on two instances gives two lines": {
			map[string]any{"targets": []map[string]any{{"instanceId": alpha, "hash": hybridID}, {"instanceId": beta, "hash": hybridID}}},
			fieldBody(0, hybridV2, hybridV2),
		},
		"an excluded target leaves its copy": {
			map[string]any{"selectAll": true, "sort": "name", "order": "asc", "excludeTargets": []map[string]any{
				{"instanceId": alpha, "hash": hybridID}, {"instanceId": beta, "hash": legacyID},
			}},
			fieldBody(3, hybridV2, pureV2Full, pureV2Full),
		},
		"a selection without the value succeeds empty": {
			map[string]any{"targets": []map[string]any{{"instanceId": alpha, "hash": legacyID}}},
			fieldBody(1),
		},
	} {
		t.Run(name, func(t *testing.T) {
			body := map[string]any{"field": "infohash_v2"}
			for key, value := range tc.body {
				body[key] = value
			}
			code, got := requestTorrentField(t, handler, allInstancesID, body)
			require.Equal(t, http.StatusOK, code, got)
			require.JSONEq(t, tc.want, got)
		})
	}
}

func TestGetTorrentField_IdentifiersRejectPartialAndUnknownRequests(t *testing.T) {
	t.Parallel()

	instanceStore, syncManager, instanceIDs := createTorrentFieldTestHarness(t, map[string][]qbt.Torrent{"alpha": identifierTorrents()})
	broken, err := instanceStore.Create(t.Context(), "beta", "http://127.0.0.1:1", "user", "pass", nil, nil, false, nil)
	require.NoError(t, err)
	handler := NewTorrentsHandler(syncManager, nil, instanceStore, nil)
	alpha := instanceIDs["alpha"]

	for name, tc := range map[string]struct {
		body map[string]any
		want int
	}{
		"select all over an unavailable instance": {
			map[string]any{"field": "qbittorrent_id", "selectAll": true, "instanceIds": []int{alpha, broken.ID}}, http.StatusServiceUnavailable,
		},
		"targets on an unavailable instance": {
			map[string]any{"field": "qbittorrent_id", "targets": []map[string]any{{"instanceId": alpha, "hash": hybridID}, {"instanceId": broken.ID, "hash": hybridID}}}, http.StatusServiceUnavailable,
		},
		"an unknown field": {
			map[string]any{"field": "infohash_v3", "selectAll": true, "instanceIds": []int{alpha}}, http.StatusBadRequest,
		},
	} {
		t.Run(name, func(t *testing.T) {
			code, got := requestTorrentField(t, handler, allInstancesID, tc.body)
			require.Equal(t, tc.want, code, got)
		})
	}
}
