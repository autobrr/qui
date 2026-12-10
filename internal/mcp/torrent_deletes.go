// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/autobrr/qui/internal/models"
)

const (
	deleteTorrentsName     = "delete_torrents"
	routeDeleteCrossSeeds  = "POST /instances/{instanceID}/torrents/delete-cross-seeds"
	sharersNamedInARefusal = 10
)

type deleteTorrentsInput struct {
	InstanceID    int            `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Hashes        []string       `json:"hashes,omitempty" jsonschema:"delete the torrents with these info hashes"`
	Filter        *torrentFilter `json:"filter,omitzero" jsonschema:"delete the torrents that match this filter, as search_torrents picks them"`
	All           bool           `json:"all,omitzero" jsonschema:"delete every torrent of the instance"`
	DeleteFiles   bool           `json:"delete_files" jsonschema:"true also deletes the files of the torrents from the disk; false keeps the files"`
	ExpectedCount int            `json:"expected_count" jsonschema:"how many torrents the user agreed to delete; qui deletes nothing when the hashes, the filter or all name another number"`
	SeedingTime   *int64         `json:"seeding_time_seconds,omitempty" jsonschema:"save a Scheduled delete instead of deleting now: qui deletes each torrent once it is complete and has seeded this many seconds"`
	Ratio         *float64       `json:"ratio,omitempty" jsonschema:"save a Scheduled delete instead of deleting now: qui deletes each torrent once it is complete and reaches this ratio. A torrent with no ratio or an infinite ratio (reported as -1, such as one that downloaded nothing) never reaches it; seeding_time_seconds still fires"`
}

type deleteTorrentsOutput struct {
	Deleted      int  `json:"deleted" jsonschema:"the number of counted torrents that qui sent to qBittorrent to delete; a torrent that another client removed during the call is in this number too"`
	DeletedFiles bool `json:"deleted_files" jsonschema:"whether qui deleted their files too"`
	Scheduled    int  `json:"scheduled,omitzero" jsonschema:"how many counted torrents qui scheduled to delete; qui deleted none of them now, and a torrent that another client removed during the call is in this number too"`
}

type sharingTorrent struct {
	InstanceID   int    `json:"instance_id"`
	InstanceName string `json:"instance_name"`
	Hash         string `json:"hash"`
	Name         string `json:"name"`
}

type uncheckedInstance struct {
	InstanceName string `json:"instance_name"`
	Reason       string `json:"reason"`
}

type sharedFiles struct {
	Matches   []sharingTorrent    `json:"matches"`
	Unchecked []uncheckedInstance `json:"unchecked_instances"`
}

type hashesBody struct {
	Hashes []string `json:"hashes"`
}

type bulkDeleteBody struct {
	Action      string   `json:"action"`
	Hashes      []string `json:"hashes"`
	DeleteFiles bool     `json:"deleteFiles,omitzero"`
	SeedingTime *int64   `json:"seedingTimeSeconds,omitempty"`
	Ratio       *float64 `json:"ratio,omitempty"`
}

func (in deleteTorrentsInput) bulkAction(hashes []string) (bulkDeleteBody, deleteTorrentsOutput) {
	switch {
	case in.SeedingTime != nil || in.Ratio != nil:
		return bulkDeleteBody{Action: actionScheduleDelete, Hashes: hashes, DeleteFiles: in.DeleteFiles, SeedingTime: in.SeedingTime, Ratio: in.Ratio},
			deleteTorrentsOutput{Scheduled: len(hashes)}
	case in.DeleteFiles:
		return bulkDeleteBody{Action: "deleteWithFiles", Hashes: hashes}, deleteTorrentsOutput{Deleted: len(hashes), DeletedFiles: true}
	}
	return bulkDeleteBody{Action: "delete", Hashes: hashes}, deleteTorrentsOutput{Deleted: len(hashes)}
}

type toolSchemas struct {
	in, out *jsonschema.Schema
}

var deleteTorrentsSchemas = sync.OnceValue(func() map[bool]toolSchemas {
	in, out := mustSchema[deleteTorrentsInput](filterSchemas()), mustSchema[deleteTorrentsOutput](nil)
	for name, kind := range map[string]string{"seeding_time_seconds": "integer", "ratio": "number"} {
		in.Properties[name].Types, in.Properties[name].Type, in.Properties[name].ExclusiveMinimum = nil, kind, new(0.0)
	}
	withoutSchedules := toolSchemas{in: in.CloneSchemas(), out: out.CloneSchemas()}
	delete(withoutSchedules.in.Properties, "seeding_time_seconds")
	delete(withoutSchedules.in.Properties, "ratio")
	delete(withoutSchedules.out.Properties, "scheduled")
	return map[bool]toolSchemas{true: {in: in, out: out}, false: withoutSchedules}
})

const (
	deleteTorrentsDescription = "Deletes the torrents of an instance that hashes, a filter or all name, and with delete_files also their files on the disk. " +
		"It runs only while the user has turned on Allow deletes in qui's MCP settings. " +
		"Count the torrents with summarize_torrents first, tell the user the count and whether the files go too, and pass the count that the user agreed to as expected_count. " +
		"qui deletes nothing when the target names another number, and deletes only the torrents that it counted, never one that arrives during the call. " +
		"With delete_files, qui also deletes nothing when a torrent outside the call uses the same files, such as a cross-seed or a hardlinked copy, and names those torrents."
	scheduleDeleteDescription = " With seeding_time_seconds, ratio, or both, qui deletes nothing now and saves a Scheduled delete for each counted torrent. " +
		"qui deletes each once it is complete and has either seeded that many seconds or reached that ratio, whichever comes first. " +
		"With delete_files, qui checks for other torrents that use the files now, not when the delete is due. " +
		"change_torrents with cancelScheduledDelete cancels a Scheduled delete."
)

func deleteTorrentsToolDescription(scheduledDelete bool) string {
	if scheduledDelete {
		return deleteTorrentsDescription + scheduleDeleteDescription
	}
	return deleteTorrentsDescription
}

var deleteTorrentsTool = namedTool{
	name:       deleteTorrentsName,
	operations: []string{routeBulkAction, routeListTorrents},
	needs:      &models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite},
	add: func(server *sdk.Server, c toolCaller) {
		schemas := deleteTorrentsSchemas()[c.scheduledDelete]
		sdk.AddTool(server, &sdk.Tool{
			Name:         c.tool,
			Description:  deleteTorrentsToolDescription(c.scheduledDelete),
			Annotations:  deleteAnnotations(),
			Meta:         deleteMeta(),
			InputSchema:  schemas.in,
			OutputSchema: schemas.out,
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
			bulk, answer := in.bulkAction(found.Strings())
			if found.Len() == 0 {
				return nil, answer, nil
			}
			instance := strconv.Itoa(in.InstanceID)
			if in.DeleteFiles {
				if err := filesRefusal(ctx, c, instance, bulk.Hashes); err != nil {
					return nil, deleteTorrentsOutput{}, err
				}
			}
			body, err := json.Marshal(bulk)
			if err != nil {
				return nil, deleteTorrentsOutput{}, err
			}
			if _, err := c.send(ctx, proof.named(c.tool, routeBulkAction), request{path: pathValues{"instanceID": instance}, body: body}); err != nil {
				return nil, deleteTorrentsOutput{}, err
			}
			counted := found.Len()
			c.recordChange(change{tool: c.tool, operation: routeBulkAction, action: bulk.Action, instance: instance, torrents: &counted})
			return nil, answer, nil
		})
	},
}

func filesRefusal(ctx context.Context, c toolCaller, instance string, hashes []string) error {
	body, err := json.Marshal(hashesBody{Hashes: hashes})
	if err != nil {
		return err
	}
	var shared sharedFiles
	if err := c.run(ctx, c.generalRead(routeDeleteCrossSeeds), request{path: pathValues{"instanceID": instance}, body: body}, &shared); err != nil {
		return fmt.Errorf("qui could not check which other torrents use these files, so it deleted nothing; call again with delete_files false to keep the files: %w", err)
	}
	if len(shared.Unchecked) > 0 {
		names := make([]string, len(shared.Unchecked))
		for i, u := range shared.Unchecked {
			names[i] = fmt.Sprintf("%s (%s)", u.InstanceName, u.Reason)
		}
		return fmt.Errorf("qui could not check the instances %s for torrents that use these files, so it deleted nothing; "+
			"call again with delete_files false to keep the files, or once those instances are back", strings.Join(names, ", "))
	}
	if len(shared.Matches) == 0 {
		return nil
	}
	named := make([]string, 0, min(len(shared.Matches), sharersNamedInARefusal))
	for _, m := range shared.Matches[:cap(named)] {
		named = append(named, fmt.Sprintf("%s (%s on instance %d, %s)", m.Name, m.Hash, m.InstanceID, m.InstanceName))
	}
	more := ""
	if rest := len(shared.Matches) - len(named); rest > 0 {
		more = fmt.Sprintf(" and %d more", rest)
	}
	ways := "keep the files with delete_files false, or add those torrents to the call"
	if slices.ContainsFunc(shared.Matches, func(m sharingTorrent) bool { return strconv.Itoa(m.InstanceID) != instance }) {
		ways = "keep the files with delete_files false, add the torrents of this instance to the call, " +
			"and delete a torrent of another instance with delete_files false first"
	}
	return fmt.Errorf("%d torrents outside this call use the files that delete_files would delete, so qui deleted nothing: %s%s; %s",
		len(shared.Matches), strings.Join(named, "; "), more, ways)
}
