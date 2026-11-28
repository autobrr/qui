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
	"time"
)

type libraryItem struct {
	lookupPath  string
	lookupQuery url.Values
	lookupList  bool
	addPath     string
	fields      string
	season      int
}

type arrLibrary struct {
	apiVersion   string
	rootFolder   string
	resource     string
	items        []libraryItem
	releaseNames []string
	lookupTerms  []string
}

const (
	sonarrFields = `{"monitored":false,"seasonFolder":true,"seriesType":%q,` +
		`"addOptions":{"monitor":"none","searchForMissingEpisodes":false,"searchForCutoffUnmetEpisodes":false}}`
	radarrFields = `{"monitored":false,"minimumAvailability":"released","addOptions":{"monitor":"none","searchForMovie":false}}`
)

var sonarrLibrary = arrLibrary{
	apiVersion: "v3",
	rootFolder: "/data/tv",
	resource:   "series",
	items: []libraryItem{
		{lookupPath: "/api/v3/series/lookup", lookupQuery: url.Values{"term": {"tvdb:81189"}}, lookupList: true,
			addPath: "/api/v3/series", season: 1, fields: fmt.Sprintf(sonarrFields, "standard")},
		{lookupPath: "/api/v3/series/lookup", lookupQuery: url.Values{"term": {"tvdb:76885"}}, lookupList: true,
			addPath: "/api/v3/series", season: 1, fields: fmt.Sprintf(sonarrFields, "anime")},
	},
	releaseNames: []string{
		"Breaking.Bad.S01E01.1080p.BluRay.x264-CAPTURE",
		"Breaking.Bad.S01.1080p.BluRay.x264-CAPTURE",
		"[CAPTURE] Cowboy Bebop - 05 [1080p]",
	},
	lookupTerms: []string{"Breaking Bad", "Cowboy Bebop"},
}

var radarrLibrary = arrLibrary{
	apiVersion: "v3",
	rootFolder: "/data/movies",
	resource:   "movie",
	items: []libraryItem{
		{lookupPath: "/api/v3/movie/lookup/tmdb", lookupQuery: url.Values{"tmdbId": {"603"}}, addPath: "/api/v3/movie", fields: radarrFields},
		{lookupPath: "/api/v3/movie/lookup/tmdb", lookupQuery: url.Values{"tmdbId": {"27205"}}, addPath: "/api/v3/movie", fields: radarrFields},
	},
	releaseNames: []string{
		"The.Matrix.1999.1080p.BluRay.x264-CAPTURE",
		"Inception.2010.2160p.UHD.BluRay.x265-CAPTURE",
	},
	lookupTerms: []string{"The Matrix", "Inception"},
}

type idResource struct {
	ID int `json:"id"`
}

func captureArr(a api, lib arrLibrary) ([]reply, error) {
	ids, err := addLibrary(a, lib)
	if err != nil {
		return nil, err
	}
	base := "/api/" + lib.apiVersion
	replies := []reply{}
	add := func(file, path string, query url.Values) error {
		body, err := get(a, path, query)
		if err != nil {
			return err
		}
		replies = append(replies, reply{file: file, body: body})
		return nil
	}
	if err := add("status.json", base+"/system/status", nil); err != nil {
		return nil, err
	}
	for _, name := range lib.releaseNames {
		if err := add("parse/"+name+".json", base+"/parse", url.Values{"title": {name}}); err != nil {
			return nil, err
		}
	}
	for _, term := range lib.lookupTerms {
		if err := add(lib.resource+"-lookup/"+term+".json", base+"/"+lib.resource+"/lookup", url.Values{"term": {term}}); err != nil {
			return nil, err
		}
	}
	for i, id := range ids {
		if err := add(fmt.Sprintf("%s/%d.json", lib.resource, id), fmt.Sprintf("%s/%s/%d", base, lib.resource, id), nil); err != nil {
			return nil, err
		}
		if season := lib.items[i].season; season > 0 {
			query := url.Values{"seriesId": {strconv.Itoa(id)}, "seasonNumber": {strconv.Itoa(season)}}
			if err := add(fmt.Sprintf("episode/%d-%d.json", id, season), base+"/episode", query); err != nil {
				return nil, err
			}
		}
	}
	return replies, nil
}

func addLibrary(a api, lib arrLibrary) ([]int, error) {
	base := "/api/" + lib.apiVersion
	var profiles []idResource
	if err := getJSON(a, base+"/qualityprofile", nil, &profiles); err != nil {
		return nil, err
	}
	if len(profiles) == 0 {
		return nil, errors.New("no quality profile")
	}
	if err := postJSON(a, base+"/rootfolder", nil, map[string]string{"path": lib.rootFolder}, nil); err != nil {
		return nil, err
	}
	ids := make([]int, 0, len(lib.items))
	for _, item := range lib.items {
		resource, err := lookupResource(a, item)
		if err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(item.fields), &resource); err != nil {
			return nil, err
		}
		root, err := json.Marshal(lib.rootFolder)
		if err != nil {
			return nil, err
		}
		resource["qualityProfileId"] = jsontext.Value(strconv.Itoa(profiles[0].ID))
		resource["rootFolderPath"] = root
		var added idResource
		if err := postJSON(a, item.addPath, nil, resource, &added); err != nil {
			return nil, err
		}
		ids = append(ids, added.ID)
	}
	for i, item := range lib.items {
		if item.season == 0 {
			continue
		}
		query := url.Values{"seriesId": {strconv.Itoa(ids[i])}, "seasonNumber": {strconv.Itoa(item.season)}}
		err := poll(5*time.Minute, func() (bool, error) {
			var episodes []idResource
			err := getJSON(a, base+"/episode", query, &episodes)
			return len(episodes) > 0, err
		})
		if err != nil {
			return nil, fmt.Errorf("episodes of series %d: %w", ids[i], err)
		}
	}
	if err := waitForCommands(a, lib.apiVersion, 5*time.Minute); err != nil {
		return nil, fmt.Errorf("commands after the library add: %w", err)
	}
	return ids, nil
}

func lookupResource(a api, item libraryItem) (map[string]jsontext.Value, error) {
	if !item.lookupList {
		var found map[string]jsontext.Value
		err := getJSON(a, item.lookupPath, item.lookupQuery, &found)
		return found, err
	}
	var found []map[string]jsontext.Value
	if err := getJSON(a, item.lookupPath, item.lookupQuery, &found); err != nil {
		return nil, err
	}
	if len(found) == 0 {
		return nil, fmt.Errorf("lookup %s found nothing", item.lookupQuery.Encode())
	}
	return found[0], nil
}
