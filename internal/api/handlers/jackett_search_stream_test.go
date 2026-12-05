// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bufio"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/jackett"
)

const streamCaps = `<?xml version="1.0" encoding="UTF-8"?><caps><limits default="100" max="100"/>` +
	`<searching><search available="yes" supportedParams="q"/><movie-search available="yes" supportedParams="q"/></searching><categories><category id="2000" name="Movies"/></categories></caps>`

func streamIndexer(t *testing.T, title string, seeders string, release <-chan struct{}) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("t") == "caps" {
			_, _ = w.Write([]byte(streamCaps))
			return
		}
		if release != nil {
			select {
			case <-release:
			case <-r.Context().Done():
				return
			}
		}
		_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed"><channel><title>stub</title>` +
			`<item><title>` + title + `</title><guid>` + title + `</guid><link>http://` + r.Host + `/dl/1</link>` +
			`<pubDate>Tue, 24 Nov 2026 08:00:00 +0000</pubDate><size>100</size><category>2000</category>` +
			`<torznab:attr name="seeders" value="` + seeders + `"/></item></channel></rss>`))
	}))
	t.Cleanup(srv.Close)
	return srv
}

type streamedLine struct {
	Type       string                  `json:"type"`
	IndexerIDs []int                   `json:"indexerIds"`
	Results    []jackett.SearchResult  `json:"results"`
	Response   *jackett.SearchResponse `json:"response"`
}

func TestSearchStreamSendsEachIndexerWhenItAnswersAndTheFullAnswerLast(t *testing.T) {
	releaseSlow := make(chan struct{})
	fast := streamIndexer(t, "Fast.Movie.2025.1080p-GRP", "5", nil)
	slow := streamIndexer(t, "Slow.Movie.2025.1080p-GRP", "9", releaseSlow)

	store := newTorznabStore(t)
	fastIndexer, err := store.CreateWithIndexerID(t.Context(), "Fast", fast.URL, "fast", "key", nil, nil, true, 0, 30, models.TorznabBackendJackett)
	require.NoError(t, err)
	slowIndexer, err := store.CreateWithIndexerID(t.Context(), "Slow", slow.URL, "slow", "key", nil, nil, true, 0, 30, models.TorznabBackendJackett)
	require.NoError(t, err)
	service := jackett.NewService(store)
	handler := NewJackettHandler(service, store)
	server := httptest.NewServer(http.HandlerFunc(handler.SearchStream))
	t.Cleanup(server.Close)

	body := `{"query":"movie 2025","categories":[2000]}`
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, server.URL, strings.NewReader(body))
	require.NoError(t, err)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Equal(t, "application/x-ndjson", resp.Header.Get("Content-Type"))

	reader := bufio.NewReader(resp.Body)
	readLine := func() streamedLine {
		t.Helper()
		raw, err := reader.ReadBytes('\n')
		require.NoError(t, err)
		var line streamedLine
		require.NoError(t, json.Unmarshal(raw, &line), string(raw))
		return line
	}

	first := readLine()
	require.Equal(t, "results", first.Type)
	require.Equal(t, []int{fastIndexer.ID}, first.IndexerIDs)
	require.Len(t, first.Results, 1)
	require.Equal(t, "Fast.Movie.2025.1080p-GRP", first.Results[0].Title)

	close(releaseSlow)

	second := readLine()
	require.Equal(t, "results", second.Type)
	require.Equal(t, []int{slowIndexer.ID}, second.IndexerIDs)
	require.Len(t, second.Results, 1)
	require.Equal(t, "Slow.Movie.2025.1080p-GRP", second.Results[0].Title)

	last := readLine()
	require.Equal(t, "done", last.Type)
	require.NotNil(t, last.Response)

	recorder := httptest.NewRecorder()
	handler.Search(recorder, httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/torznab/search", strings.NewReader(body)))
	require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
	var plain jackett.SearchResponse
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &plain))
	require.Equal(t, plain.Total, last.Response.Total)
	require.Equal(t, plain.Results, last.Response.Results)

	_, err = reader.ReadByte()
	require.Error(t, err, "the stream ends after the done line")
}

func TestSearchStreamDoneLineNamesTheIndexersThatDidNotAnswer(t *testing.T) {
	answering := streamIndexer(t, "Live.Movie.2025.1080p-GRP", "5", nil)
	failing := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("t") == "caps" {
			_, _ = w.Write([]byte(streamCaps))
			return
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	t.Cleanup(failing.Close)

	store := newTorznabStore(t)
	_, err := store.CreateWithIndexerID(t.Context(), "Answering", answering.URL, "answering", "key", nil, nil, true, 0, 30, models.TorznabBackendJackett)
	require.NoError(t, err)
	failingIndexer, err := store.CreateWithIndexerID(t.Context(), "Failing", failing.URL, "failing", "key", nil, nil, true, 0, 30, models.TorznabBackendJackett)
	require.NoError(t, err)
	handler := NewJackettHandler(jackett.NewService(store), store)
	server := httptest.NewServer(http.HandlerFunc(handler.SearchStream))
	t.Cleanup(server.Close)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, server.URL, strings.NewReader(`{"query":"movie 2025","categories":[2000]}`))
	require.NoError(t, err)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	type doneLine struct {
		Type     string `json:"type"`
		Response struct {
			Partial           bool  `json:"partial"`
			MissingIndexerIDs []int `json:"missingIndexerIds"`
		} `json:"response"`
	}
	scanner := bufio.NewScanner(resp.Body)
	var last doneLine
	for scanner.Scan() {
		var line doneLine
		require.NoError(t, json.Unmarshal(scanner.Bytes(), &line), scanner.Text())
		last = line
	}
	require.NoError(t, scanner.Err())
	require.Equal(t, "done", last.Type)
	require.True(t, last.Response.Partial)
	require.Equal(t, []int{failingIndexer.ID}, last.Response.MissingIndexerIDs)
}
