// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

type addTorrentInput struct {
	InstanceID int      `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Links      []string `json:"links" jsonschema:"magnet links and http or https links to .torrent files; qBittorrent fetches a web link itself"`
	Category   string   `json:"category,omitempty" jsonschema:"the category of the new torrents"`
	Tags       []string `json:"tags,omitempty" jsonschema:"the tags of the new torrents"`
	SavePath   string   `json:"save_path,omitempty" jsonschema:"the folder to save the new torrents in; the category or qBittorrent decides when left out"`
	Stopped    *bool    `json:"stopped,omitzero" jsonschema:"true adds the torrents stopped, false starts them; qBittorrent's own setting decides when left out"`
}

type failedLink struct {
	Link  string `json:"link"`
	Error string `json:"error"`
}

type addTorrentOutput struct {
	Added       int          `json:"added" jsonschema:"the number of links that qBittorrent took"`
	Failed      int          `json:"failed" jsonschema:"the number of links that qBittorrent refused"`
	FailedLinks []failedLink `json:"failed_links,omitempty"`
}

type addTorrentAnswer struct {
	Added      int `json:"added"`
	Failed     int `json:"failed"`
	FailedURLs []struct {
		URL   string `json:"url"`
		Error string `json:"error"`
	} `json:"failedURLs"`
}

const routeAddTorrent = "POST /instances/{instanceID}/torrents"

var addTorrentTool = namedTool{
	name:       "add_torrent",
	operations: []string{routeAddTorrent},
	add: func(server *sdk.Server, c toolCaller) {
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Adds torrents to an instance from magnet links and web links, with a category, tags, a save path and whether they start stopped. " +
				"To add a .torrent file from the user's computer, tell the user to do it in qui.",
			Annotations: &sdk.ToolAnnotations{DestructiveHint: new(false), OpenWorldHint: new(true)},
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in addTorrentInput) (*sdk.CallToolResult, addTorrentOutput, error) {
			out, err := addTorrent(ctx, c, in)
			return nil, out, err
		})
	},
}

func addTorrent(ctx context.Context, c toolCaller, in addTorrentInput) (addTorrentOutput, error) {
	if len(in.Links) == 0 {
		return addTorrentOutput{}, errors.New("name at least one magnet link or web link")
	}
	for _, link := range in.Links {
		if strings.ContainsAny(link, ",\n") {
			return addTorrentOutput{}, fmt.Errorf("%q holds a comma or a line break, where qui splits links; give each link without one, or do this in qui", link)
		}
		if err := checkLink(link); err != nil {
			return addTorrentOutput{}, err
		}
	}
	form := url.Values{"urls": {strings.Join(in.Links, "\n")}}
	if in.Category != "" {
		form.Set("category", in.Category)
	}
	if len(in.Tags) > 0 {
		form.Set("tags", strings.Join(in.Tags, ","))
	}
	if in.SavePath != "" {
		form.Set("savepath", in.SavePath)
	}
	if in.Stopped != nil {
		form.Set("paused", strconv.FormatBool(*in.Stopped))
	}

	op := c.operation(routeAddTorrent)
	instance := strconv.Itoa(in.InstanceID)
	var answer addTorrentAnswer
	if err := c.run(ctx, op, request{path: pathValues{"instanceID": instance}, form: form}, &answer); err != nil {
		return addTorrentOutput{}, err
	}
	c.recordChange(change{tool: c.tool, operation: op.op.key(), instance: instance, torrents: &answer.Added})

	out := addTorrentOutput{Added: answer.Added, Failed: answer.Failed}
	for _, failed := range answer.FailedURLs {
		out.FailedLinks = append(out.FailedLinks, failedLink{Link: failed.URL, Error: failed.Error})
	}
	return out, nil
}

func checkLink(link string) error {
	parsed, err := url.Parse(strings.TrimSpace(link))
	if err == nil {
		switch strings.ToLower(parsed.Scheme) {
		case "magnet", "http", "https":
			return nil
		}
	}
	return fmt.Errorf("%q is not a magnet link or an http or https link; to add a .torrent file, do this in qui", link)
}
