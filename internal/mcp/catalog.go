// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	_ "embed"
	"encoding/json/v2"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"sync"

	"github.com/autobrr/qui/internal/models"
)

//go:embed operations.json
var catalogJSON []byte

type Reach string

const (
	ReachNamedTool   Reach = "named tool"
	ReachGeneral     Reach = "general"
	ReachDestructive Reach = "destructive"
	ReachOffLimits   Reach = "off limits"
)

type CatalogEntry struct {
	Method       string             `json:"method"`
	Route        string             `json:"route"`
	Permission   *models.Permission `json:"permission,omitempty"`
	AllInstances bool               `json:"all_instances,omitzero"`
	Reach        Reach              `json:"reach"`
	Tools        []string           `json:"tools,omitempty"`
	Reason       string             `json:"reason,omitempty"`
}

func (e CatalogEntry) Key() string {
	return e.Method + " " + e.Route
}

type Operation struct {
	entry CatalogEntry
}

func (op *Operation) key() string {
	return op.entry.Key()
}

func (op *Operation) level() models.PermissionLevel {
	if op.entry.Permission == nil {
		return models.LevelRead
	}
	return op.entry.Permission.Level
}

func (op *Operation) permissionText() string {
	if op.entry.Permission == nil {
		return ""
	}
	return op.entry.Permission.String()
}

func (op *Operation) allowedFor(key *models.APIKey) bool {
	return op.holdsPermission(key) && !op.limitedOut(key)
}

func (op *Operation) holdsPermission(key *models.APIKey) bool {
	return key == nil || op.entry.Permission == nil || key.Allows(op.entry.Permission.Area, op.entry.Permission.Level)
}

func (op *Operation) limitedOut(key *models.APIKey) bool {
	return op.entry.AllInstances && key != nil && len(key.InstanceIDs) > 0
}

func (op *Operation) runningTools() []string {
	switch op.entry.Reach {
	case ReachNamedTool:
		return op.entry.Tools
	case ReachGeneral:
		return []string{operationToolFor(op.level())}
	case ReachDestructive:
		return []string{deleteOperationTool}
	default:
		return nil
	}
}

const deleteOperationTool = "delete_operation"

func operationToolFor(level models.PermissionLevel) string {
	switch level {
	case models.LevelRun:
		return "run_operation"
	case models.LevelWrite:
		return "write_operation"
	default:
		return "read_operation"
	}
}

func (op *Operation) generalFor(level models.PermissionLevel) (generalOperation, error) {
	switch op.entry.Reach {
	case ReachNamedTool:
		return generalOperation{}, fmt.Errorf("%s is the job of %s; call that tool instead", op.key(), toolList(op.entry.Tools))
	case ReachOffLimits:
		return generalOperation{}, fmt.Errorf("%s is off limits: %s", op.key(), op.entry.Reason)
	case ReachDestructive:
		return generalOperation{}, fmt.Errorf("%s deletes data; deletes run through `%s`", op.key(), deleteOperationTool)
	case ReachGeneral:
		if op.level() != level {
			return generalOperation{}, fmt.Errorf("%s needs %s; run it through `%s`", op.key(), op.permissionText(), operationToolFor(op.level()))
		}
		return generalOperation{op}, nil
	}
	return generalOperation{}, fmt.Errorf("%s has the Reach %q, which no tool runs", op.key(), op.entry.Reach)
}

func toolList(tools []string) string {
	quoted := make([]string, len(tools))
	for i, tool := range tools {
		quoted[i] = "`" + tool + "`"
	}
	return strings.Join(quoted, " or ")
}

type runnable interface {
	operation() *Operation
}

type generalOperation struct {
	op *Operation
}

func (g generalOperation) operation() *Operation {
	return g.op
}

type namedOperation struct {
	op *Operation
}

func (n namedOperation) operation() *Operation {
	return n.op
}

type catalog struct {
	operations []*Operation
	byKey      map[string]*Operation
}

var operationCatalog = sync.OnceValue(func() *catalog {
	var entries []CatalogEntry
	if err := json.Unmarshal(catalogJSON, &entries); err != nil {
		panic(fmt.Sprintf("the Operation catalog does not parse: %v", err))
	}
	c := &catalog{byKey: make(map[string]*Operation, len(entries))}
	for _, entry := range entries {
		op := &Operation{entry: entry}
		c.operations = append(c.operations, op)
		c.byKey[entry.Key()] = op
	}
	return c
})

var errNoOperation = errors.New("search_operations lists the Operations that exist")

func (c *catalog) find(key string) (*Operation, error) {
	method, route, _ := strings.Cut(strings.TrimSpace(key), " ")
	route = strings.TrimSpace(route)
	if trimmed, ok := strings.CutPrefix(route, "/api/"); ok {
		route = "/" + trimmed
	}
	if op, ok := c.byKey[strings.ToUpper(method)+" "+route]; ok {
		return op, nil
	}
	return nil, fmt.Errorf("qui has no Operation %q; %w", key, errNoOperation)
}

func (c *catalog) named(tool, key string) namedOperation {
	op, err := c.find(key)
	if err != nil || op.entry.Reach != ReachNamedTool || !slices.Contains(op.entry.Tools, tool) {
		panic(fmt.Sprintf("the Operation catalog gives %s no Named tool line for %s", key, tool))
	}
	return namedOperation{op}
}

func (c *catalog) generalRead(key string) generalOperation {
	op, err := c.find(key)
	if err != nil {
		panic(err.Error())
	}
	general, err := op.generalFor(models.LevelRead)
	if err != nil {
		panic(err.Error())
	}
	return general
}

type pathValues map[string]string

func (op *Operation) instance(values pathValues) string {
	if !strings.Contains(op.entry.Route, "{instanceID}") {
		return ""
	}
	return values["instanceID"]
}

func (op *Operation) path(values pathValues) (string, error) {
	var path strings.Builder
	rest := op.entry.Route
	for {
		before, param, found := strings.Cut(rest, "{")
		path.WriteString(before)
		if !found {
			return path.String(), nil
		}
		name, after, _ := strings.Cut(param, "}")
		value := values[name]
		if value == "" || value == "." || value == ".." {
			return "", fmt.Errorf("%s needs the path parameter %s", op.key(), name)
		}
		path.WriteString(url.PathEscape(value))
		rest = after
	}
}
