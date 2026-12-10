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
	changeTorrentsName          = "change_torrents"
	actionScheduleDelete        = "scheduleDelete"
	actionCancelScheduledDelete = "cancelScheduledDelete"
	routeBulkAction             = "POST /instances/{instanceID}/torrents/bulk-action"
	routeTorrentField           = "POST /instances/{instanceID}/torrents/field"
	deletesTurnedOff            = "deletes are turned off in qui's MCP settings"
	scheduleDeleteRefusal       = "change_torrents refuses scheduleDelete: use delete_torrents with seeding_time_seconds or ratio, and expected_count after the user agrees to the count"
	trackerEditRefusal          = "editTrackers is off limits: this changes an address that qBittorrent calls with a stored credential, do this in qui"
	shareLimitRemoval           = "change_torrents never sets a limit that can remove torrents, also while deletes are allowed"
	trackerRemoval              = "change_torrents never removes trackers, so that the user approves each removal; " +
		"remove them from one torrent with `delete_operation` and DELETE /instances/{instanceID}/torrents/{hash}/trackers, " +
		"whose urls takes whole tracker URLs, and qui shows an MCP client only their scheme and host, so ask the user for the URLs"
)

var (
	deleteActions    = []string{"delete", "deleteWithFiles"}
	scheduleActions  = []string{actionScheduleDelete, actionCancelScheduledDelete}
	scheduleFields   = []string{"seedingTimeSeconds", "ratio", "blockCrossSeeds"}
	selectionFields  = []string{"action", "hashes", "targets", "selectAll", "filters", "search", "excludeHashes", "excludeTargets", "instanceIds", "deleteFiles"}
	keptLimitEnds    = []string{"Stop", "EnableSuperSeeding"}
	shareLimitFields = []string{"ratioLimit", "seedingTimeLimit", "inactiveSeedingTimeLimit"}
	errNoTarget      = errors.New("name the torrents to change: give hashes, a filter, or all set to true")
	errManyTargets   = errors.New("name the torrents one way only: hashes, a filter, or all set to true")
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
	Changed int `json:"changed" jsonschema:"the number of torrents that qui sent the action to"`
}

func (in changeTorrentsInput) target() (torrentTarget, error) {
	return pickTorrents(in.Hashes, in.Filter, in.All)
}

func pickTorrents(hashes []string, filter *torrentFilter, all bool) (torrentTarget, error) {
	hasFilter := filter != nil && !filter.empty()
	named := 0
	for _, given := range []bool{len(hashes) > 0, hasFilter, all} {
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
		return torrentTarget{filter: *filter}, nil
	}
	var target torrentTarget
	for _, value := range hashes {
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
		return errors.New(trackerRemoval)
	case "editTrackers":
		return errors.New(trackerEditRefusal)
	case actionScheduleDelete:
		return errors.New(scheduleDeleteRefusal)
	case "setShareLimit":
		if end := in.option("shareLimitAction"); !slices.Contains(keptLimitEnds, end) {
			return fmt.Errorf("a share limit that ends in %s can remove torrents, and %s; give shareLimitAction Stop or EnableSuperSeeding, or set this limit in qui",
				cmp.Or(end, "Default, which follows the global setting of qBittorrent,"), shareLimitRemoval)
		}
	}
	return nil
}

type torrentFieldRequest struct {
	Field   string            `json:"field"`
	Hashes  []string          `json:"hashes,omitempty"`
	Filters apiTorrentFilters `json:"filters"`
	Search  string            `json:"search,omitempty"`
}

type torrentFieldAnswer struct {
	Values []string `json:"values"`
}

func resolveTorrents(ctx context.Context, c toolCaller, instanceID int, target torrentTarget) (*infohash.Set, apiTorrentList, error) {
	list, err := listTorrents(ctx, c, instanceID, target.filter, url.Values{"limit": {"1"}})
	if err != nil {
		return nil, apiTorrentList{}, err
	}
	fields := torrentFieldRequest{Field: "hash", Filters: target.filter.apiFilters(), Search: target.filter.Text}
	for _, hash := range target.hashes {
		fields.Hashes = append(fields.Hashes, hash.String())
	}
	body, err := json.Marshal(fields)
	if err != nil {
		return nil, apiTorrentList{}, err
	}
	var answer torrentFieldAnswer
	req := request{path: pathValues{"instanceID": strconv.Itoa(instanceID)}, body: body}
	if err := c.run(ctx, c.generalRead(routeTorrentField), req, &answer); err != nil {
		return nil, apiTorrentList{}, err
	}
	found := infohash.NewSet()
	for _, value := range answer.Values {
		if hash, err := infohash.Parse(value); err == nil {
			found.Add(hash)
		}
	}
	return found, list, nil
}

func (in changeTorrentsInput) instanceRefusal(list apiTorrentList) error {
	if in.Action == "setShareLimit" && !list.ShareLimitsActionSupported {
		return errors.New("qBittorrent on this instance keeps no share limit action for each torrent, so the limit follows its global action, " +
			"which can remove torrents, and " + shareLimitRemoval + "; set this limit in qui")
	}
	return nil
}

func bulkActionSchema() *apiSchema {
	op := operationCatalog().named(changeTorrentsName, routeBulkAction).op
	doc := apiDescriptions().of(op)
	if doc == nil || doc.Body == nil {
		panic("the API description of " + routeBulkAction + " has no body")
	}
	return apiDescriptions().resolve(doc.Body)
}

func bulkActions(scheduledDelete bool) []string {
	actionSchema := bulkActionSchema().Properties["action"]
	if actionSchema == nil {
		panic("the API description of " + routeBulkAction + " has no action")
	}
	var actions []string
	for _, value := range actionSchema.Enum {
		if action, ok := value.(string); ok && !slices.Contains(deleteActions, action) && (scheduledDelete || !slices.Contains(scheduleActions, action)) {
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

var changeTorrentsInputSchemas = sync.OnceValue(func() map[bool]*jsonschema.Schema {
	schema := mustSchema[changeTorrentsInput](filterSchemas())
	options := &jsonschema.Schema{Type: "object", Properties: map[string]*jsonschema.Schema{}, AdditionalProperties: &jsonschema.Schema{Not: &jsonschema.Schema{}}}
	for name, field := range bulkActionSchema().Properties {
		if !slices.Contains(selectionFields, name) && !slices.Contains(scheduleFields, name) {
			options.Properties[name] = asJSONSchema(field)
		}
	}
	options.Description = schema.Properties["options"].Description
	schema.Properties["options"] = options
	withSchedules := schema.CloneSchemas()
	schema.Properties["action"].Enum = enumOf(bulkActions(false))
	withSchedules.Properties["action"].Enum = enumOf(bulkActions(true))
	return map[bool]*jsonschema.Schema{false: schema, true: withSchedules}
})

const (
	changeTorrentsDescription = "Runs a bulk action of the torrent list, such as pause, resume, recheck, reannounce, setCategory, addTags or setLocation, " +
		"on the torrents of an instance that hashes, a filter or all name, and answers how many torrents it changed. " +
		"It has no preview step: count first with summarize_torrents when the user did not name the torrents. " +
		"It removes no trackers: delete_operation does that, one torrent at a time. " +
		"setShareLimit takes only the shareLimitAction Stop or EnableSuperSeeding, and editTrackers is off limits."
	cancelScheduledDeleteDescription = " It schedules no delete: delete_torrents does that. " +
		"cancelScheduledDelete cancels the Scheduled delete of the named torrents, even while deletes are turned off."
)

func changeTorrentsToolDescription(scheduledDelete bool) string {
	if scheduledDelete {
		return changeTorrentsDescription + cancelScheduledDeleteDescription
	}
	return changeTorrentsDescription
}

var changeTorrentsOutputSchema = sync.OnceValue(func() *jsonschema.Schema {
	return mustSchema[changeTorrentsOutput](nil)
})

var changeTorrentsTool = namedTool{
	name:       changeTorrentsName,
	operations: []string{routeBulkAction, routeListTorrents},
	needs:      &models.Permission{Area: models.AreaTorrents, Level: models.LevelWrite},
	add: func(server *sdk.Server, c toolCaller) {
		sdk.AddTool(server, &sdk.Tool{
			Name:         c.tool,
			Description:  changeTorrentsToolDescription(c.scheduledDelete),
			Annotations:  &sdk.ToolAnnotations{DestructiveHint: new(true), OpenWorldHint: new(true)},
			InputSchema:  changeTorrentsInputSchemas()[c.scheduledDelete],
			OutputSchema: changeTorrentsOutputSchema(),
		}, func(ctx context.Context, _ *sdk.CallToolRequest, in changeTorrentsInput) (*sdk.CallToolResult, changeTorrentsOutput, error) {
			target, err := in.target()
			if err != nil {
				return nil, changeTorrentsOutput{}, err
			}
			if err := in.refusal(); err != nil {
				return nil, changeTorrentsOutput{}, err
			}
			found, list, err := resolveTorrents(ctx, c, in.InstanceID, target)
			if err != nil {
				return nil, changeTorrentsOutput{}, err
			}
			if err := in.instanceRefusal(list); err != nil {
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
