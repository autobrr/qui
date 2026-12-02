// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	changeTorrentsName = "change_torrents"
	routeBulkAction    = "POST /instances/{instanceID}/torrents/bulk-action"
	maxListPage        = 2000
	maxResolveReads    = 3
	deletesTurnedOff   = "deletes are turned off in qui's MCP settings"
	trackerEditRefusal = "editTrackers is off limits: this changes an address that qBittorrent calls with a stored credential, do this in qui"
)

var (
	deleteActions    = []string{"delete", "deleteWithFiles"}
	selectionFields  = []string{"action", "hashes", "targets", "selectAll", "filters", "search", "excludeHashes", "excludeTargets", "instanceIds", "deleteFiles"}
	keptLimitEnds    = []string{"Stop", "EnableSuperSeeding"}
	shareLimitFields = []string{"ratioLimit", "seedingTimeLimit", "inactiveSeedingTimeLimit"}
	errNoTarget      = errors.New("name the torrents to change: give hashes, a filter, or all set to true")
	errManyTargets   = errors.New("name the torrents one way only: hashes, a filter, or all set to true")
	errListMoved     = errors.New("torrents came or went on the instance while qui read the list, so qui changed nothing; call the tool again")
)

type bulkAction string

type torrentTarget struct {
	hashes []infohash.Hash
	filter torrentFilter
}

type changeTorrentsInput struct {
	InstanceID int                       `json:"instance_id" jsonschema:"the ID of the instance, from list_instances"`
	Action     bulkAction                `json:"action" jsonschema:"the bulk action of the torrent list to run"`
	Hashes     []string                  `json:"hashes,omitempty" jsonschema:"change the torrents with these info hashes"`
	Filter     *torrentFilter            `json:"filter,omitzero" jsonschema:"change the torrents that match this filter, as search_torrents picks them"`
	All        bool                      `json:"all,omitzero" jsonschema:"change every torrent of the instance"`
	Options    map[string]jsontext.Value `json:"options,omitempty" jsonschema:"the fields that the action takes, such as the category of setCategory"`
}

type changeTorrentsOutput struct {
	Changed int `json:"changed" jsonschema:"the number of torrents that the action changed"`
}

func (in changeTorrentsInput) target() (torrentTarget, error) {
	hasFilter := in.Filter != nil && !in.Filter.empty()
	named := 0
	for _, given := range []bool{len(in.Hashes) > 0, hasFilter, in.All} {
		if given {
			named++
		}
	}
	switch {
	case named == 0:
		return torrentTarget{}, errNoTarget
	case named > 1:
		return torrentTarget{}, errManyTargets
	case hasFilter:
		return torrentTarget{filter: *in.Filter}, nil
	}
	var target torrentTarget
	for _, value := range in.Hashes {
		hash, err := infohash.Parse(value)
		if err != nil {
			return torrentTarget{}, fmt.Errorf("%q is not an info hash: %w", value, err)
		}
		target.hashes = append(target.hashes, hash)
	}
	return target, nil
}

func (in changeTorrentsInput) option(name string) string {
	var value string
	if raw, ok := in.Options[name]; ok && json.Unmarshal(raw, &value) == nil {
		return strings.TrimSpace(value)
	}
	return ""
}

func (in changeTorrentsInput) refusal() error {
	switch in.Action {
	case "removeTrackers":
		return errors.New("removeTrackers removes trackers, which counts as a delete, and " + deletesTurnedOff)
	case "editTrackers":
		return errors.New(trackerEditRefusal)
	case "setShareLimit":
		if end := in.option("shareLimitAction"); !slices.Contains(keptLimitEnds, end) {
			return fmt.Errorf("a share limit that ends in %s can remove torrents, which counts as a delete, and %s; give shareLimitAction Stop or EnableSuperSeeding",
				cmp.Or(end, "Default, which follows the global setting of qBittorrent,"), deletesTurnedOff)
		}
	}
	return nil
}

func resolveTorrents(ctx context.Context, c toolCaller, instanceID int, target torrentTarget) (*infohash.Set, error) {
	filter := target.filter
	for _, hash := range target.hashes {
		filter.hashes = append(filter.hashes, hash.String())
	}
	for range maxResolveReads {
		found, settled, err := readTorrentHashes(ctx, c, instanceID, filter)
		if err != nil || settled {
			return found, err
		}
	}
	return nil, errListMoved
}

func readTorrentHashes(ctx context.Context, c toolCaller, instanceID int, filter torrentFilter) (*infohash.Set, bool, error) {
	found := infohash.NewSet()
	total := 0
	for page := 0; ; page++ {
		list, err := listTorrents(ctx, c, instanceID, filter, url.Values{
			"sort": {"added_on"}, "order": {"asc"}, "limit": {strconv.Itoa(maxListPage)}, "page": {strconv.Itoa(page)},
		})
		if err != nil {
			return nil, false, err
		}
		if page == 0 {
			total = list.Total
		} else if list.Total != total {
			return nil, false, nil
		}
		for _, row := range list.Torrents {
			if hash, err := infohash.Parse(*row.Hash); err == nil {
				found.Add(hash)
			}
		}
		if !list.HasMore || len(list.Torrents) == 0 {
			return found, true, nil
		}
	}
}

func bulkActionSchema() *apiSchema {
	op := operationCatalog().named(changeTorrentsName, routeBulkAction).op
	doc := apiDescriptions().of(op)
	if doc == nil || doc.Body == nil {
		panic("the API description of " + routeBulkAction + " has no body")
	}
	return apiDescriptions().resolve(doc.Body)
}

func bulkActions() []string {
	actionSchema := bulkActionSchema().Properties["action"]
	if actionSchema == nil {
		panic("the API description of " + routeBulkAction + " has no action")
	}
	var actions []string
	for _, value := range actionSchema.Enum {
		if action, ok := value.(string); ok && !slices.Contains(deleteActions, action) {
			actions = append(actions, action)
		}
	}
	return actions
}

func asJSONSchema(schema *apiSchema) *jsonschema.Schema {
	raw, err := json.Marshal(schema)
	if err != nil {
		panic(err)
	}
	var out jsonschema.Schema
	if err := json.Unmarshal(raw, &out); err != nil {
		panic(fmt.Sprintf("the API description of %s does not convert to a JSON Schema: %v", routeBulkAction, err))
	}
	return &out
}

var changeTorrentsInputSchema = sync.OnceValue(func() *jsonschema.Schema {
	schema := mustSchema[changeTorrentsInput](filterSchemas())
	options := &jsonschema.Schema{Type: "object", Properties: map[string]*jsonschema.Schema{}, AdditionalProperties: &jsonschema.Schema{Not: &jsonschema.Schema{}}}
	for name, field := range bulkActionSchema().Properties {
		if !slices.Contains(selectionFields, name) {
			options.Properties[name] = asJSONSchema(field)
		}
	}
	options.Description = schema.Properties["options"].Description
	schema.Properties["options"] = options
	schema.Properties["action"].Enum = enumOf(bulkActions())
	return schema
})

var changeTorrentsOutputSchema = sync.OnceValue(func() *jsonschema.Schema {
	return mustSchema[changeTorrentsOutput](nil)
})

var changeTorrentsTool = namedTool{
	name:       changeTorrentsName,
	operations: []string{routeBulkAction, routeListTorrents},
	needs:      &models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite},
	add: func(server *sdk.Server, c toolCaller) {
		sdk.AddTool(server, &sdk.Tool{
			Name: c.tool,
			Description: "Runs a bulk action of the torrent list, such as pause, resume, recheck, reannounce, setCategory, addTags or setLocation, " +
				"on the torrents of an instance that hashes, a filter or all name, and answers how many torrents it changed. " +
				"It has no preview step: count first with summarize_torrents when the user did not name the torrents. " +
				"It deletes nothing: removeTrackers counts as a delete, setShareLimit takes only the shareLimitAction Stop or EnableSuperSeeding, " +
				"and editTrackers is off limits.",
			Annotations:  &sdk.ToolAnnotations{DestructiveHint: new(true), OpenWorldHint: new(true)},
			InputSchema:  changeTorrentsInputSchema(),
			OutputSchema: changeTorrentsOutputSchema(),
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in changeTorrentsInput) (*sdk.CallToolResult, changeTorrentsOutput, error) {
			target, err := in.target()
			if err != nil {
				return nil, changeTorrentsOutput{}, err
			}
			if err := in.refusal(); err != nil {
				return nil, changeTorrentsOutput{}, err
			}
			found, err := resolveTorrents(ctx, c, in.InstanceID, target)
			if err != nil {
				return nil, changeTorrentsOutput{}, err
			}
			if found.Len() == 0 {
				return nil, changeTorrentsOutput{}, nil
			}
			body, err := in.bulkActionBody(found)
			if err != nil {
				return nil, changeTorrentsOutput{}, err
			}
			instance := strconv.Itoa(in.InstanceID)
			if _, err := c.send(ctx, c.operation(routeBulkAction), request{path: pathValues{"instanceID": instance}, body: body}); err != nil {
				return nil, changeTorrentsOutput{}, err
			}
			changed := found.Len()
			c.recordChange(change{tool: c.tool, operation: routeBulkAction, action: string(in.Action), instance: instance, torrents: &changed})
			return nil, changeTorrentsOutput{Changed: changed}, nil
		})
	},
}

func (in changeTorrentsInput) bulkActionBody(found *infohash.Set) ([]byte, error) {
	body := make(map[string]jsontext.Value, len(in.Options)+len(shareLimitFields)+2)
	maps.Copy(body, in.Options)
	if in.Action == "setShareLimit" {
		for _, field := range shareLimitFields {
			if _, given := body[field]; !given {
				body[field] = jsontext.Value("-2")
			}
		}
	}
	action, err := json.Marshal(string(in.Action))
	if err != nil {
		return nil, err
	}
	hashes, err := json.Marshal(found.Strings())
	if err != nil {
		return nil, err
	}
	body["action"], body["hashes"] = action, hashes
	return json.Marshal(body)
}
