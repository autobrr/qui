// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"cmp"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"text/template"
	"text/template/parse"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/pathutil"
)

const (
	templateOpening = "{{"
	doThisInQui     = "the user adds this in qui"
	hashOutOfPlace  = "a rule from an MCP client can hold a torrent hash only as the value of a HASH, INFOHASH_V1 or INFOHASH_V2 condition with EQUAL or NOT_EQUAL; "
)

var (
	unreadFields       = []ConditionField{models.FieldComment, FieldMagnetURI}
	wholeHashFields    = []ConditionField{FieldHash, FieldInfohashV1, FieldInfohashV2}
	wholeTrackerFields = []ConditionField{FieldTracker, FieldTrackers}
	unsortedFields     = slices.Concat(unreadFields, wholeHashFields, wholeTrackerFields)
	shownPathVariables = []string{"Name", "Category", "Tracker", categorySavePathVariable, defaultSavePathVariable, currentSavePathVariable}
	pathFunctions      = template.FuncMap{"sanitize": pathutil.SanitizePathSegment}
)

func HiddenReadError(conditions *models.ActionConditions, sorting *models.SortingConfig) error {
	if err := hiddenRead(reflect.ValueOf(conditions)); err != nil {
		return err
	}
	return hiddenRead(reflect.ValueOf(sorting))
}

func hiddenRead(value reflect.Value) error {
	switch value.Kind() {
	case reflect.Pointer, reflect.Interface:
		if value.IsNil() {
			return nil
		}
		return hiddenRead(value.Elem())
	case reflect.Struct:
		return hiddenReadOfStruct(value)
	case reflect.Slice, reflect.Array:
		for i := range value.Len() {
			if err := hiddenRead(value.Index(i)); err != nil {
				return err
			}
		}
	case reflect.Map:
		for _, key := range value.MapKeys() {
			if err := cmp.Or(hiddenRead(key), hiddenRead(value.MapIndex(key))); err != nil {
				return err
			}
		}
	case reflect.String:
		return hiddenReadOfText(value)
	default:
		return nil
	}
	return nil
}

func hiddenReadOfStruct(value reflect.Value) error {
	if condition, isCondition := reflect.TypeAssert[RuleCondition](value); isCondition {
		if err := conditionRead(&condition); err != nil {
			return err
		}
		return cmp.Or(hiddenRead(reflect.ValueOf(condition.Instances)), hiddenRead(reflect.ValueOf(condition.Conditions)))
	}
	for i := range value.NumField() {
		if !value.Type().Field(i).IsExported() {
			continue
		}
		if err := hiddenRead(value.Field(i)); err != nil {
			return err
		}
	}
	return nil
}

func hiddenReadOfText(value reflect.Value) error {
	field, isField := reflect.TypeAssert[ConditionField](value)
	switch {
	case !isField && infohash.HoldsRun(value.String()):
		return errors.New(hashOutOfPlace + doThisInQui)
	case !isField:
		return templateRead(value.String())
	case slices.Contains(unsortedFields, field):
		return fmt.Errorf("a rule from an MCP client cannot sort or score by %s, because an MCP client gets no info hash, no torrent comment and no link past its host; %s", field, doThisInQui)
	}
	return nil
}

func conditionRead(condition *RuleCondition) error {
	whole := !condition.Regex && (condition.Operator == OperatorEqual || condition.Operator == OperatorNotEqual)
	isHash := slices.Contains(wholeHashFields, condition.Field)
	switch {
	case infohash.HoldsRun(condition.GroupID), !isHash && infohash.HoldsRun(condition.Value):
		return errors.New(hashOutOfPlace + doThisInQui)
	case slices.Contains(unreadFields, condition.Field):
		return fmt.Errorf("a rule from an MCP client cannot test %s, because an MCP client gets no torrent comment and no magnet link; %s", condition.Field, doThisInQui)
	case isHash:
		if _, err := infohash.Parse(condition.Value); err != nil || !whole {
			return fmt.Errorf("a rule from an MCP client can test %s only with EQUAL or NOT_EQUAL and a whole torrent hash, with no regex; %s", condition.Field, doThisInQui)
		}
	case slices.Contains(wholeTrackerFields, condition.Field) && !whole:
		return fmt.Errorf("a rule from an MCP client can test %s only with EQUAL or NOT_EQUAL and a tracker domain, with no regex, because an MCP client gets no link past its host; use trackerPattern, or %s", condition.Field, doThisInQui)
	}
	return nil
}

func templateRead(text string) error {
	if !strings.Contains(text, templateOpening) {
		return nil
	}
	parsed, err := parsePathTemplate(text)
	if err != nil {
		return fmt.Errorf("a rule from an MCP client cannot hold %q, because qui cannot read it as a template; %s", text, doThisInQui)
	}
	shown := !slices.ContainsFunc(parsed.Templates(), func(defined *template.Template) bool {
		return defined.Tree != nil && !templateShowsOnly(defined.Root, shownPathVariables)
	})
	if !shown {
		return fmt.Errorf("a template in a rule from an MCP client can use only %s, with no variable and no bare dot, because an MCP client gets no info hash; %s",
			"."+strings.Join(shownPathVariables, ", ."), doThisInQui)
	}
	return nil
}

func templateShowsOnly(node parse.Node, variables []string) bool {
	switch n := node.(type) {
	case *parse.ListNode:
		return n == nil || !slices.ContainsFunc(n.Nodes, func(child parse.Node) bool { return !templateShowsOnly(child, variables) })
	case *parse.ActionNode:
		return templateShowsOnly(n.Pipe, variables)
	case *parse.IfNode:
		return templateShowsOnly(n.Pipe, variables) && templateShowsOnly(n.List, variables) && templateShowsOnly(n.ElseList, variables)
	case *parse.PipeNode:
		return n == nil || len(n.Decl) == 0 && !slices.ContainsFunc(n.Cmds, func(command *parse.CommandNode) bool { return !templateShowsOnly(command, variables) })
	case *parse.CommandNode:
		return !slices.ContainsFunc(n.Args, func(argument parse.Node) bool { return !templateShowsOnly(argument, variables) })
	case *parse.FieldNode:
		return slices.Contains(variables, n.Ident[0])
	case *parse.TextNode, *parse.StringNode, *parse.NumberNode, *parse.BoolNode, *parse.IdentifierNode, *parse.CommentNode:
		return true
	default:
		return false
	}
}
