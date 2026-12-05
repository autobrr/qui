// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/url"
	"strconv"
)

const torznabIndexerName = "Capture Torznab"

func captureProwlarr(a api, torznabURL string) ([]reply, error) {
	id, err := addTorznabIndexer(a, torznabURL)
	if err != nil {
		return nil, err
	}
	indexer := "/api/v1/indexer/" + strconv.Itoa(id)
	calls := []struct {
		file, path string
		query      url.Values
	}{
		{"indexers.json", "/api/v1/indexer", nil},
		{fmt.Sprintf("indexer/%d.json", id), indexer, nil},
		{fmt.Sprintf("newznab/%d/caps.xml", id), indexer + "/newznab", url.Values{"t": {"caps"}, "apikey": {apiKey}}},
		{fmt.Sprintf("newznab/%d/search.xml", id), indexer + "/newznab", url.Values{"t": {"search"}, "q": {"Capture"}, "apikey": {apiKey}}},
	}
	replies := make([]reply, 0, len(calls))
	for _, call := range calls {
		body, err := get(a, call.path, call.query)
		if err != nil {
			return nil, err
		}
		replies = append(replies, reply{file: call.file, body: body})
	}
	return replies, nil
}

func addTorznabIndexer(a api, torznabURL string) (int, error) {
	var profiles []idResource
	if err := getJSON(a, "/api/v1/appprofile", nil, &profiles); err != nil {
		return 0, err
	}
	if len(profiles) == 0 {
		return 0, errors.New("no app profile")
	}
	var schemas []map[string]jsontext.Value
	if err := getJSON(a, "/api/v1/indexer/schema", nil, &schemas); err != nil {
		return 0, err
	}
	var indexer map[string]jsontext.Value
	for _, schema := range schemas {
		var implementation string
		if json.Unmarshal(schema["implementation"], &implementation) == nil && implementation == "Torznab" {
			indexer = schema
			break
		}
	}
	if indexer == nil {
		return 0, errors.New("prowlarr has no Torznab indexer schema")
	}
	var fields []map[string]jsontext.Value
	if err := json.Unmarshal(indexer["fields"], &fields); err != nil {
		return 0, fmt.Errorf("Torznab schema fields: %w", err)
	}
	values := map[string]string{"baseUrl": torznabURL, "apiPath": "/api", "apiKey": apiKey}
	for _, field := range fields {
		var name string
		if err := json.Unmarshal(field["name"], &name); err != nil {
			return 0, fmt.Errorf("Torznab schema field: %w", err)
		}
		if value, ok := values[name]; ok {
			data, err := json.Marshal(value)
			if err != nil {
				return 0, err
			}
			field["value"] = data
			delete(values, name)
		}
	}
	if len(values) > 0 {
		return 0, fmt.Errorf("the Torznab schema lacks the fields %v", values)
	}
	set := map[string]string{
		"name":         strconv.Quote(torznabIndexerName),
		"enable":       "true",
		"appProfileId": strconv.Itoa(profiles[0].ID),
		"priority":     "25",
	}
	for key, value := range set {
		indexer[key] = jsontext.Value(value)
	}
	encoded, err := json.Marshal(fields)
	if err != nil {
		return 0, err
	}
	indexer["fields"] = encoded
	var added idResource
	if err := postJSON(a, "/api/v1/indexer", url.Values{"forceSave": {"true"}}, indexer, &added); err != nil {
		return 0, err
	}
	return added.ID, nil
}
