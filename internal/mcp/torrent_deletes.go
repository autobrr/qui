// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"strconv"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/autobrr/qui/internal/models"
)

const deleteTorrentsName = "delete_torrents"

type deleteTorrentsInput struct {
	InstanceID    int            `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Hashes        []string       `json:"hashes,omitempty" jsonschema:"delete the torrents with these info hashes"`
	Filter        *torrentFilter `json:"filter,omitzero" jsonschema:"delete the torrents that match this filter, as search_torrents picks them"`
	All           bool           `json:"all,omitzero" jsonschema:"delete every torrent of the instance"`
	DeleteFiles   bool           `json:"delete_files" jsonschema:"true also deletes the files of the torrents from the disk; false keeps the files"`
	ExpectedCount int            `json:"expected_count" jsonschema:"how many torrents the user agreed to delete; qui deletes nothing when the hashes, the filter or all name another number"`
}

type deleteTorrentsOutput struct {
	Deleted      int  `json:"deleted" jsonschema:"the number of counted torrents that qui sent to qBittorrent to delete; a torrent that another client removed during the call is in this number too"`
	DeletedFiles bool `json:"deleted_files" jsonschema:"whether qui deleted their files too"`
}

type bulkDeleteBody struct {
	Action string   `json:"action"`
	Hashes []string `json:"hashes"`
}

var deleteTorrentsSchemas = sync.OnceValues(func() (*jsonschema.Schema, *jsonschema.Schema) {
	return mustSchema[deleteTorrentsInput](filterSchemas()), mustSchema[deleteTorrentsOutput](nil)
})

var deleteTorrentsTool = namedTool{
	name:       deleteTorrentsName,
	operations: []string{routeBulkAction, routeListTorrents},
	needs:      &models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite},
	add: func(server *sdk.Server, c toolCaller) {
		inputSchema, outputSchema := deleteTorrentsSchemas()
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Deletes the torrents of an instance that hashes, a filter or all name, and with delete_files also their files on the disk. " +
				"It runs only while the user has turned on Allow deletes in qui's MCP settings. " +
				"Count the torrents with summarize_torrents first, tell the user the count and whether the files go too, and pass the count that the user agreed to as expected_count. " +
				"qui deletes nothing when the target names another number, and deletes only the torrents that it counted, never one that arrives during the call.",
			Annotations:  deleteAnnotations(),
			Meta:         deleteMeta(),
			InputSchema:  inputSchema,
			OutputSchema: outputSchema,
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in deleteTorrentsInput) (*sdk.CallToolResult, deleteTorrentsOutput, error) {
			proof, err := c.deletesAllowed(ctx)
			if err != nil {
				return nil, deleteTorrentsOutput{}, err
			}
			target, err := pickTorrents(in.Hashes, in.Filter, in.All)
			if err != nil {
				return nil, deleteTorrentsOutput{}, err
			}
			found, _, err := resolveTorrents(ctx, c, in.InstanceID, target)
			if err != nil {
				return nil, deleteTorrentsOutput{}, err
			}
			if found.Len() != in.ExpectedCount {
				return nil, deleteTorrentsOutput{}, fmt.Errorf("the call names %d torrents, not the %d that it expects, so qui deleted nothing; "+
					"tell the user that %d torrents match, and call again only with the count that the user agrees to", found.Len(), in.ExpectedCount, found.Len())
			}
			if found.Len() == 0 {
				return nil, deleteTorrentsOutput{DeletedFiles: in.DeleteFiles}, nil
			}
			action := "delete"
			if in.DeleteFiles {
				action = "deleteWithFiles"
			}
			body, err := json.Marshal(bulkDeleteBody{Action: action, Hashes: found.Strings()})
			if err != nil {
				return nil, deleteTorrentsOutput{}, err
			}
			instance := strconv.Itoa(in.InstanceID)
			if _, err := c.send(ctx, proof.named(c.tool, routeBulkAction), request{path: pathValues{"instanceID": instance}, body: body}); err != nil {
				return nil, deleteTorrentsOutput{}, err
			}
			deleted := found.Len()
			c.recordChange(change{tool: c.tool, operation: routeBulkAction, action: action, instance: instance, torrents: &deleted})
			return nil, deleteTorrentsOutput{Deleted: deleted, DeletedFiles: in.DeleteFiles}, nil
		})
	},
}
