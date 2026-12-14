// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"mime"
	"net/http/httptest"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/autobrr/qui/internal/models"
)

const (
	defaultSearchLimit = 10
	maxSearchLimit     = 50
)

type looseString string

func (s *looseString) UnmarshalJSON(raw []byte) error {
	var text string
	if json.Unmarshal(raw, &text) == nil {
		*s = looseString(text)
		return nil
	}
	switch jsontext.Value(raw).Kind() {
	case '0', 't', 'f':
		*s = looseString(raw)
		return nil
	default:
		return fmt.Errorf("want a string, a number or a boolean, got %s", raw)
	}
}

type searchOperationsInput struct {
	Words string                `json:"words" jsonschema:"words that describe the job, for example pause torrents"`
	Area  models.PermissionArea `json:"area,omitempty" jsonschema:"search only the Operations of this Permission area"`
	Limit int                   `json:"limit,omitempty" jsonschema:"the most matches to return; 10 when left out, at most 50"`
}

type operationSummary struct {
	Operation          string   `json:"operation" jsonschema:"the method and route, which get_operation and the Operation tools take"`
	Summary            string   `json:"summary,omitempty"`
	Permission         string   `json:"permission,omitempty" jsonschema:"the Permission that the API key needs"`
	Reach              Reach    `json:"reach"`
	Tools              []string `json:"tools,omitempty" jsonschema:"the tools that run it"`
	KeyCanRun          bool     `json:"key_can_run" jsonschema:"whether this API key holds the Permission"`
	MissingPermission  string   `json:"missing_permission,omitempty" jsonschema:"the Permission that this API key lacks"`
	NeedsEveryInstance bool     `json:"needs_every_instance,omitzero" jsonschema:"a key with an Instance limit cannot run it"`
	OffLimits          string   `json:"off_limits,omitempty" jsonschema:"why no MCP tool runs it"`
}

type searchOperationsOutput struct {
	Matches []operationSummary `json:"matches"`
	Total   int                `json:"total" jsonschema:"the number of Operations that match, also those past the limit"`
}

type getOperationInput struct {
	Operation string `json:"operation" jsonschema:"the method and route, as search_operations gives it"`
}

type getOperationOutput struct {
	Operation          string                `json:"operation"`
	Summary            string                `json:"summary,omitempty"`
	Description        string                `json:"description,omitempty"`
	Permission         string                `json:"permission,omitempty"`
	Reach              Reach                 `json:"reach"`
	Tools              []string              `json:"tools,omitempty"`
	KeyCanRun          bool                  `json:"key_can_run"`
	MissingPermission  string                `json:"missing_permission,omitempty"`
	NeedsEveryInstance bool                  `json:"needs_every_instance,omitzero"`
	OffLimits          string                `json:"off_limits,omitempty"`
	Parameters         []*apiParameter       `json:"parameters,omitempty" jsonschema:"the path and query parameters"`
	Body               *apiSchema            `json:"body,omitempty" jsonschema:"the JSON Schema of the request body"`
	BodyType           string                `json:"body_type,omitempty"`
	BodyRequired       bool                  `json:"body_required,omitzero"`
	Schemas            map[string]*apiSchema `json:"schemas,omitempty" jsonschema:"the schemas that the parameters and the body name with $ref"`
}

type operationInput struct {
	Operation string                 `json:"operation" jsonschema:"the method and route, as search_operations gives it"`
	Path      map[string]looseString `json:"path,omitempty" jsonschema:"the path parameters by name, for example {\"instanceID\": 1}"`
	Query     map[string]looseString `json:"query,omitempty" jsonschema:"the query parameters by name"`
	Body      jsontext.Value         `json:"body,omitempty" jsonschema:"the JSON body, for an Operation that takes one"`
}

type operationOutput struct {
	Answer jsontext.Value `json:"answer" jsonschema:"the JSON that qui answered"`
}

var operationToolSchemas = sync.OnceValue(func() map[reflect.Type]*jsonschema.Schema {
	areas := make([]any, 0, len(models.PermissionAreas))
	for _, info := range models.PermissionAreas {
		areas = append(areas, string(info.Area))
	}
	return map[reflect.Type]*jsonschema.Schema{
		reflect.TypeFor[models.PermissionArea](): {Type: "string", Enum: areas},
		reflect.TypeFor[looseString]():           {Types: []string{"string", "number", "integer", "boolean"}},
		reflect.TypeFor[jsontext.Value]():        {},
		reflect.TypeFor[apiSchema]():             {Type: "object"},
	}
})

type operationToolSchemaSet struct {
	searchIn, searchOut, getIn, getOut, operationIn, operationOut *jsonschema.Schema
}

var operationToolSchemaSets = sync.OnceValue(func() operationToolSchemaSet {
	types := operationToolSchemas()
	return operationToolSchemaSet{
		searchIn: mustSchema[searchOperationsInput](types), searchOut: mustSchema[searchOperationsOutput](types),
		getIn: mustSchema[getOperationInput](types), getOut: mustSchema[getOperationOutput](types),
		operationIn: mustSchema[operationInput](types), operationOut: mustSchema[operationOutput](types),
	}
})

func summarize(op *Operation, doc *operationDoc, key *models.APIKey) operationSummary {
	out := operationSummary{Operation: op.key(), Permission: op.permissionText(), Reach: op.entry.Reach, Tools: op.runningTools()}
	if doc != nil {
		out.Summary = doc.Summary
	}
	out.NeedsEveryInstance = op.entry.AllInstances
	switch {
	case op.entry.Reach == ReachOffLimits:
		out.OffLimits = op.entry.Reason
	case op.allowedFor(key):
		out.KeyCanRun = true
	case !op.holdsPermission(key):
		out.MissingPermission = op.permissionText()
	}
	return out
}

func addOperationTools(server *sdk.Server, c caller, key *models.APIKey) {
	schemas := operationToolSchemaSets()
	sdk.AddTool(server, &sdk.Tool{
		Name: "search_operations",
		Description: "Searches everything that qui's API can do, by words over the route, the summary, the description, the parameters and the body. " +
			"Each match names the tool that runs it, whether this API key may run it, and why it is off limits when no tool runs it.",
		Annotations:  readOnly(),
		InputSchema:  schemas.searchIn,
		OutputSchema: schemas.searchOut,
	}, func(_ context.Context, _ *sdk.CallToolRequest, in searchOperationsInput) (*sdk.CallToolResult, searchOperationsOutput, error) {
		hits := searchOperations(in.Words, in.Area)
		limit := min(max(cmp.Or(in.Limit, defaultSearchLimit), 1), maxSearchLimit)
		out := searchOperationsOutput{Matches: []operationSummary{}, Total: len(hits)}
		for _, hit := range hits[:min(limit, len(hits))] {
			out.Matches = append(out.Matches, summarize(hit.entry.op, hit.entry.doc, key))
		}
		return nil, out, nil
	})

	sdk.AddTool(server, &sdk.Tool{
		Name:         "get_operation",
		Description:  "Gives the description, the parameters and the body of one Operation that search_operations found.",
		Annotations:  readOnly(),
		InputSchema:  schemas.getIn,
		OutputSchema: schemas.getOut,
	}, func(_ context.Context, _ *sdk.CallToolRequest, in getOperationInput) (*sdk.CallToolResult, getOperationOutput, error) {
		op, err := operationCatalog().find(in.Operation)
		if err != nil {
			return nil, getOperationOutput{}, err
		}
		return nil, describeOperation(op, key), nil
	})

	sdk.AddTool(server, &sdk.Tool{
		Name: "read_operation",
		Description: "Runs an Operation that only reads, with its path parameters, its query and, for a read that uses POST, its body. " +
			"Another tool runs a Named tool Operation, a change or a delete; the refusal names it.",
		Annotations:  readOnlyOpenWorld(),
		InputSchema:  schemas.operationIn,
		OutputSchema: schemas.operationOut,
	}, func(ctx context.Context, _ *sdk.CallToolRequest, in operationInput) (*sdk.CallToolResult, operationOutput, error) {
		op, _, sent, err := sendGeneral(ctx, c, models.LevelRead, in)
		if err != nil {
			return nil, operationOutput{}, err
		}
		answer, err := c.passOn(op, sent)
		return nil, operationOutput{Answer: answer}, err
	})

	addChangeTools(server, c, key, schemas)
}

func describeOperation(op *Operation, key *models.APIKey) getOperationOutput {
	described := apiDescriptions()
	doc := described.of(op)
	summary := summarize(op, doc, key)
	out := getOperationOutput{
		Operation: summary.Operation, Summary: summary.Summary, Permission: summary.Permission, Reach: summary.Reach,
		Tools: summary.Tools, KeyCanRun: summary.KeyCanRun, MissingPermission: summary.MissingPermission, NeedsEveryInstance: summary.NeedsEveryInstance,
		OffLimits: summary.OffLimits,
	}
	if doc == nil {
		return out
	}
	out.Description, out.Body, out.BodyType, out.BodyRequired = doc.Description, doc.Body, doc.BodyType, doc.BodyRequired
	roots := []*apiSchema{doc.Body}
	for _, param := range doc.Parameters {
		named := *param
		if named.In == "path" {
			named.Name = routeParamName(op.entry.Route, named.Name)
		}
		out.Parameters = append(out.Parameters, &named)
		roots = append(roots, param.Schema)
	}
	out.Schemas = described.referenced(roots...)
	return out
}

func routeParamName(route, name string) string {
	for rest := route; ; {
		_, param, found := strings.Cut(rest, "{")
		if !found {
			return name
		}
		var routeName string
		routeName, rest, _ = strings.Cut(param, "}")
		if strings.EqualFold(routeName, name) {
			return routeName
		}
	}
}

func sendGeneral(ctx context.Context, c caller, level models.PermissionLevel, in operationInput) (*Operation, request, *httptest.ResponseRecorder, error) {
	op, err := operationCatalog().find(in.Operation)
	if err != nil {
		return nil, request{}, nil, err
	}
	general, err := op.generalFor(level)
	if err != nil {
		return nil, request{}, nil, err
	}
	req := in.request()
	answer, err := c.send(ctx, general, req)
	return op, req, answer, err
}

func (in operationInput) request() request {
	req := request{path: pathValues{}, query: url.Values{}, body: in.Body}
	for name, value := range in.Path {
		req.path[name] = string(value)
	}
	for name, value := range in.Query {
		req.query.Set(name, string(value))
	}
	return req
}

func (c caller) passOn(op *Operation, answer *httptest.ResponseRecorder) (jsontext.Value, error) {
	contentType := answer.Header().Get("Content-Type")
	if mediaType, _, _ := mime.ParseMediaType(contentType); contentType != "" && mediaType != "application/json" {
		return nil, fmt.Errorf("%s answers with %s, which this tool cannot pass on; do this in qui", op.key(), mediaType)
	}
	body := answer.Body.Bytes()
	if len(body) == 0 {
		return jsontext.Value("null"), nil
	}
	if !jsontext.Value(body).IsValid() {
		return nil, fmt.Errorf("%s answered with something that is not JSON; do this in qui", op.key())
	}
	if slices.Contains(orderedOperations, op.key()) {
		return jsontext.Value(body), nil
	}
	return c.hidden.inStandInOrder(body)
}
