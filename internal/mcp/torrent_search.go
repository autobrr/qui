// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"maps"
	"net/url"
	"reflect"
	"slices"
	"strconv"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	routeListTorrents = "GET /instances/{instanceID}/torrents"
	maxSearchRows     = 100
	maxCountEntries   = 100
)

type sortOrder string

type searchTorrentsInput struct {
	InstanceID int           `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Filter     torrentFilter `json:"filter,omitzero" jsonschema:"which torrents to return; every torrent when left out"`
	Sort       sortField     `json:"sort,omitempty" jsonschema:"the field to sort by"`
	Order      sortOrder     `json:"order,omitempty"`
	Limit      int           `json:"limit,omitempty" jsonschema:"the number of rows on a page"`
	Page       int           `json:"page,omitempty" jsonschema:"the page to return; the first page is 1"`
	Fields     []rowField    `json:"fields,omitempty" jsonschema:"the fields of each row; the hash always comes"`
}

type summarizeTorrentsInput struct {
	InstanceID int           `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Filter     torrentFilter `json:"filter,omitzero" jsonschema:"which torrents to count and add up; every torrent when left out"`
}

type torrentTotals struct {
	Total         int   `json:"total" jsonschema:"the number of torrents that match"`
	Size          int64 `json:"size" jsonschema:"the size of the torrents that match; torrents with the same content path count once"`
	DownloadSpeed int64 `json:"download_speed"`
	UploadSpeed   int64 `json:"upload_speed"`
}

type searchTorrentsOutput struct {
	Torrents []torrentRow  `json:"torrents"`
	HasMore  bool          `json:"has_more" jsonschema:"whether a later page holds more rows"`
	Matches  torrentTotals `json:"matches"`
}

type countEntry struct {
	Name  string `json:"name" jsonschema:"an empty name counts the torrents with none"`
	Count int    `json:"count"`
	Size  int64  `json:"size,omitzero"`
}

type countGroup struct {
	Values   []countEntry `json:"values" jsonschema:"at most 100, the most torrents first"`
	Distinct int          `json:"distinct" jsonschema:"the number of different values, also those past the first 100"`
}

type sidebarCounts struct {
	Total         int          `json:"total" jsonschema:"the number of torrents on the instance"`
	TrackerHealth bool         `json:"tracker_health" jsonschema:"whether qBittorrent on this instance reports tracker health; when false, status leaves out unregistered, tracker_down and tracker_error, because qui cannot tell them"`
	Status        []countEntry `json:"status"`
	Categories    countGroup   `json:"categories"`
	Tags          countGroup   `json:"tags"`
	Trackers      countGroup   `json:"trackers" jsonschema:"tracker domains"`
}

type summarizeTorrentsOutput struct {
	Matches  torrentTotals `json:"matches"`
	Instance sidebarCounts `json:"instance" jsonschema:"the counts of every torrent on the instance, whatever the filter"`
}

type apiTorrentStats struct {
	TotalDownloadSpeed int64 `json:"totalDownloadSpeed"`
	TotalUploadSpeed   int64 `json:"totalUploadSpeed"`
	TotalSize          int64 `json:"totalSize"`
}

type apiTorrentCounts struct {
	Status        map[string]int   `json:"status"`
	Categories    map[string]int   `json:"categories"`
	CategorySizes map[string]int64 `json:"categorySizes"`
	Tags          map[string]int   `json:"tags"`
	TagSizes      map[string]int64 `json:"tagSizes"`
	Trackers      map[string]int   `json:"trackers"`
	Total         int              `json:"total"`
}

type apiTorrentList struct {
	Torrents  []torrentRow     `json:"torrents"`
	Total     int              `json:"total"`
	HasMore   bool             `json:"hasMore"`
	Stats     apiTorrentStats  `json:"stats"`
	Counts    apiTorrentCounts `json:"counts"`
	ExprError string           `json:"exprError"`

	TrackerHealthSupported     bool `json:"trackerHealthSupported"`
	ShareLimitsActionSupported bool `json:"shareLimitsActionSupported"`
}

func (l apiTorrentList) totals() torrentTotals {
	return torrentTotals{
		Total: l.Total, Size: l.Stats.TotalSize, DownloadSpeed: l.Stats.TotalDownloadSpeed, UploadSpeed: l.Stats.TotalUploadSpeed,
	}
}

func filterSchemas() map[reflect.Type]*jsonschema.Schema {
	return map[reflect.Type]*jsonschema.Schema{
		reflect.TypeFor[torrentStatus](): {Type: "string", Enum: enumOf(torrentStatuses)},
		reflect.TypeFor[rowField]():      {Type: "string", Enum: enumOf(rowFields())},
		reflect.TypeFor[sortField]():     {Type: "string", Enum: enumOf(sortFields())},
		reflect.TypeFor[sortOrder]():     {Type: "string", Enum: []any{"asc", "desc"}},
	}
}

var searchTorrentsInputSchema = sync.OnceValue(func() *jsonschema.Schema {
	schema := mustSchema[searchTorrentsInput](filterSchemas())
	props := schema.Properties
	props["sort"].Default = mustDefault("added_on")
	props["order"].Default = mustDefault("desc")
	props["limit"].Minimum, props["limit"].Maximum, props["limit"].Default = new(1.0), new(float64(maxSearchRows)), mustDefault(25)
	props["page"].Minimum, props["page"].Default = new(1.0), mustDefault(1)
	props["fields"].Default = mustDefault(defaultRowFields)
	return schema
})

var summarizeTorrentsInputSchema = sync.OnceValue(func() *jsonschema.Schema {
	return mustSchema[summarizeTorrentsInput](filterSchemas())
})

func mustDefault(value any) []byte {
	raw, err := json.Marshal(value)
	if err != nil {
		panic(err)
	}
	return raw
}

func listTorrents(ctx context.Context, c toolCaller, instanceID int, filter torrentFilter, page url.Values) (apiTorrentList, error) {
	query, err := filter.query()
	if err != nil {
		return apiTorrentList{}, err
	}
	maps.Copy(query, page)
	var list apiTorrentList
	req := request{path: pathValues{"instanceID": strconv.Itoa(instanceID)}, query: query}
	if err := c.run(ctx, c.operation(routeListTorrents), req, &list); err != nil {
		return apiTorrentList{}, err
	}
	if err := expressionError(list.ExprError); err != nil {
		return apiTorrentList{}, err
	}
	if !list.TrackerHealthSupported && slices.ContainsFunc(filter.Status, isTrackerHealthStatus) {
		return apiTorrentList{}, errNoTrackerHealth
	}
	return list, nil
}

var searchTorrentsTool = namedTool{
	name:       searchTorrentsName,
	operations: []string{routeListTorrents},
	add: func(server *sdk.Server, c toolCaller) {
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Lists the torrents of an instance that match a filter, sorted and a page at a time, with the number that match and their total size. " +
				"To count torrents or add up their sizes, call summarize_torrents instead.",
			Annotations: readOnly(),
			InputSchema: searchTorrentsInputSchema(),
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in searchTorrentsInput) (*sdk.CallToolResult, searchTorrentsOutput, error) {
			list, err := listTorrents(ctx, c, in.InstanceID, in.Filter, url.Values{
				"sort": {string(in.Sort)}, "order": {string(in.Order)},
				"limit": {strconv.Itoa(in.Limit)}, "page": {strconv.Itoa(in.Page - 1)},
			})
			if err != nil {
				return nil, searchTorrentsOutput{}, err
			}
			rows := list.Torrents
			if rows == nil {
				rows = []torrentRow{}
			}
			answerRows(rows, in.Fields)
			return nil, searchTorrentsOutput{Torrents: rows, HasMore: list.HasMore, Matches: list.totals()}, nil
		})
	},
}

var summarizeTorrentsTool = namedTool{
	name:       summarizeTorrentsName,
	operations: []string{routeListTorrents},
	add: func(server *sdk.Server, c toolCaller) {
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Counts the torrents of an instance that match a filter and adds up their size, without rows. " +
				"It also gives the number of torrents of the whole instance for each status, category, tag and tracker.",
			Annotations: readOnly(),
			InputSchema: summarizeTorrentsInputSchema(),
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in summarizeTorrentsInput) (*sdk.CallToolResult, summarizeTorrentsOutput, error) {
			list, err := listTorrents(ctx, c, in.InstanceID, in.Filter, url.Values{"limit": {"1"}})
			if err != nil {
				return nil, summarizeTorrentsOutput{}, err
			}
			return nil, summarizeTorrentsOutput{Matches: list.totals(), Instance: list.Counts.instance(list.TrackerHealthSupported)}, nil
		})
	},
}

var countedAs = map[torrentStatus]torrentStatus{"stalled_seeding": "stalled_uploading"}

func (c apiTorrentCounts) instance(trackerHealth bool) sidebarCounts {
	status := make([]countEntry, 0, len(torrentStatuses))
	for _, name := range torrentStatuses {
		if trackerHealth || !isTrackerHealthStatus(name) {
			status = append(status, countEntry{Name: string(name), Count: c.Status[string(cmp.Or(countedAs[name], name))]})
		}
	}
	return sidebarCounts{
		Total:         c.Total,
		TrackerHealth: trackerHealth,
		Status:        status,
		Categories:    countGroupOf(c.Categories, c.CategorySizes),
		Tags:          countGroupOf(c.Tags, c.TagSizes),
		Trackers:      countGroupOf(c.Trackers, nil),
	}
}

func countGroupOf(counts map[string]int, sizes map[string]int64) countGroup {
	entries := make([]countEntry, 0, len(counts))
	for name, count := range counts {
		entries = append(entries, countEntry{Name: name, Count: count, Size: sizes[name]})
	}
	slices.SortFunc(entries, func(a, b countEntry) int {
		return cmp.Or(cmp.Compare(b.Count, a.Count), cmp.Compare(a.Name, b.Name))
	})
	return countGroup{Values: entries[:min(len(entries), maxCountEntries)], Distinct: len(entries)}
}
