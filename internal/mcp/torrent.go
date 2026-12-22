// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"reflect"
	"slices"
	"strconv"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

const maxTorrentFiles = 50

type torrentPart string

const (
	partProperties torrentPart = "properties"
	partTrackers   torrentPart = "trackers"
	partFiles      torrentPart = "files"
)

var torrentParts = []torrentPart{partProperties, partTrackers, partFiles}

type getTorrentInput struct {
	InstanceID int           `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Hash       string        `json:"hash" jsonschema:"the hash of the torrent, as search_torrents gives it"`
	Parts      []torrentPart `json:"parts,omitempty" jsonschema:"the parts to return; every part when left out"`
}

type torrentProperties struct {
	Name                   string  `json:"name"`
	Hash                   string  `json:"hash"`
	InfohashV1             string  `json:"infohash_v1"`
	InfohashV2             string  `json:"infohash_v2"`
	SavePath               string  `json:"save_path"`
	DownloadPath           string  `json:"download_path"`
	Comment                string  `json:"comment"`
	CreatedBy              string  `json:"created_by"`
	IsPrivate              bool    `json:"is_private"`
	TotalSize              int64   `json:"total_size"`
	PieceSize              int64   `json:"piece_size"`
	PiecesHave             int     `json:"pieces_have"`
	PiecesNum              int     `json:"pieces_num"`
	AdditionDate           int64   `json:"addition_date"`
	CompletionDate         int64   `json:"completion_date"`
	CreationDate           int64   `json:"creation_date"`
	LastSeen               int64   `json:"last_seen"`
	TimeElapsed            int64   `json:"time_elapsed"`
	SeedingTime            int64   `json:"seeding_time"`
	Eta                    int64   `json:"eta"`
	Reannounce             int64   `json:"reannounce"`
	TotalDownloaded        int64   `json:"total_downloaded"`
	TotalDownloadedSession int64   `json:"total_downloaded_session"`
	TotalUploaded          int64   `json:"total_uploaded"`
	TotalUploadedSession   int64   `json:"total_uploaded_session"`
	TotalWasted            int64   `json:"total_wasted"`
	ShareRatio             float64 `json:"share_ratio"`
	DlSpeed                int64   `json:"dl_speed"`
	DlSpeedAvg             int64   `json:"dl_speed_avg"`
	UpSpeed                int64   `json:"up_speed"`
	UpSpeedAvg             int64   `json:"up_speed_avg"`
	DlLimit                int64   `json:"dl_limit"`
	UpLimit                int64   `json:"up_limit"`
	Seeds                  int     `json:"seeds"`
	SeedsTotal             int     `json:"seeds_total"`
	Peers                  int     `json:"peers"`
	PeersTotal             int     `json:"peers_total"`
	NbConnections          int     `json:"nb_connections"`
	NbConnectionsLimit     int     `json:"nb_connections_limit"`
}

type trackerStatus int

var trackerStatusNames = []string{"disabled", "not contacted", "working", "updating", "not working", "tracker error", "unreachable"}

func (s trackerStatus) String() string {
	if s >= 0 && int(s) < len(trackerStatusNames) {
		return trackerStatusNames[s]
	}
	return "unknown status " + strconv.Itoa(int(s))
}

type apiTracker struct {
	URL           string        `json:"url"`
	Status        trackerStatus `json:"status"`
	Message       string        `json:"msg"`
	NumPeers      int           `json:"num_peers"`
	NumSeeds      int           `json:"num_seeds"`
	NumLeechers   int           `json:"num_leeches"`
	NumDownloaded int           `json:"num_downloaded"`
}

type torrentTracker struct {
	URL           string `json:"url"`
	Status        string `json:"status"`
	Message       string `json:"message"`
	NumPeers      int    `json:"num_peers"`
	NumSeeds      int    `json:"num_seeds"`
	NumLeechers   int    `json:"num_leechers"`
	NumDownloaded int    `json:"num_downloaded"`
}

type torrentFile struct {
	Index        int     `json:"index"`
	Name         string  `json:"name"`
	Size         int64   `json:"size"`
	Progress     float64 `json:"progress"`
	Priority     int     `json:"priority"`
	IsSeed       bool    `json:"is_seed,omitzero"`
	Availability float64 `json:"availability"`
}

type getTorrentOutput struct {
	Properties *torrentProperties `json:"properties,omitzero"`
	Trackers   []torrentTracker   `json:"trackers,omitempty"`
	Files      []torrentFile      `json:"files,omitempty" jsonschema:"at most 50 files, in the order of the torrent"`
	TotalFiles int                `json:"total_files,omitzero" jsonschema:"the number of files in the torrent, also those past the first 50"`
}

var getTorrentInputSchema = sync.OnceValue(func() *jsonschema.Schema {
	return mustSchema[getTorrentInput](map[reflect.Type]*jsonschema.Schema{
		reflect.TypeFor[torrentPart](): {Type: "string", Enum: []any{string(partProperties), string(partTrackers), string(partFiles)}},
	})
})

const (
	routeTorrentProperties = "GET /instances/{instanceID}/torrents/{hash}/properties"
	routeTorrentTrackers   = "GET /instances/{instanceID}/torrents/{hash}/trackers"
	routeTorrentFiles      = "GET /instances/{instanceID}/torrents/{hash}/files"
)

var getTorrentTool = namedTool{
	name:       "get_torrent",
	operations: []string{routeTorrentProperties, routeTorrentTrackers, routeTorrentFiles},
	add: func(server *sdk.Server, c toolCaller) {
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Gives one torrent by its hash: its properties, its trackers with their status and message, and up to 50 of its files. " +
				"Use it to find out why a torrent does not download or seed.",
			Annotations: readOnly(),
			InputSchema: getTorrentInputSchema(),
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in getTorrentInput) (*sdk.CallToolResult, getTorrentOutput, error) {
			out, err := getTorrent(ctx, c, in)
			return nil, out, err
		})
	},
}

func getTorrent(ctx context.Context, c toolCaller, in getTorrentInput) (getTorrentOutput, error) {
	var out getTorrentOutput
	req := request{path: pathValues{"instanceID": strconv.Itoa(in.InstanceID), "hash": in.Hash}}
	parts := in.Parts
	if len(parts) == 0 {
		parts = torrentParts
	}
	if slices.Contains(parts, partProperties) {
		out.Properties = &torrentProperties{}
		if err := c.run(ctx, c.operation(routeTorrentProperties), req, out.Properties); err != nil {
			return getTorrentOutput{}, err
		}
	}
	if slices.Contains(parts, partTrackers) {
		var trackers []apiTracker
		if err := c.run(ctx, c.operation(routeTorrentTrackers), req, &trackers); err != nil {
			return getTorrentOutput{}, err
		}
		out.Trackers = make([]torrentTracker, 0, len(trackers))
		for _, t := range trackers {
			out.Trackers = append(out.Trackers, torrentTracker{
				URL: t.URL, Status: t.Status.String(), Message: t.Message,
				NumPeers: t.NumPeers, NumSeeds: t.NumSeeds, NumLeechers: t.NumLeechers, NumDownloaded: t.NumDownloaded,
			})
		}
	}
	if slices.Contains(parts, partFiles) {
		var files []torrentFile
		if err := c.run(ctx, c.operation(routeTorrentFiles), req, &files); err != nil {
			return getTorrentOutput{}, err
		}
		out.TotalFiles = len(files)
		out.Files = files[:min(len(files), maxTorrentFiles)]
	}
	return out, nil
}
