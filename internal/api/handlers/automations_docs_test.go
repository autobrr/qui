// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"

	"github.com/autobrr/qui/internal/models"
)

type docRuleFile struct {
	QuiWorkflows int               `json:"quiWorkflows"`
	Global       []json.RawMessage `json:"global"`
	Instances    []struct {
		Name      string            `json:"name"`
		Workflows []json.RawMessage `json:"workflows"`
	} `json:"instances"`
}

func checkDocBlock(block []byte) (ruleFile bool, errs []error) {
	instance := &models.Instance{ID: 1, HasLocalFilesystemAccess: true}
	var probe map[string]json.RawMessage
	if err := json.Unmarshal(block, &probe); err != nil {
		return false, []error{err}
	}
	if _, ok := probe["quiWorkflows"]; !ok {
		if _, err := decodeAutomationPayload(bytes.NewReader(block), models.InstanceRuleOwner(instance.ID), instance, nil, true); err != nil {
			return false, []error{err}
		}
		return false, nil
	}

	dec := json.NewDecoder(bytes.NewReader(block))
	dec.DisallowUnknownFields()
	var file docRuleFile
	if err := dec.Decode(&file); err != nil {
		return true, []error{fmt.Errorf("rule file: %w", err)}
	}
	if file.QuiWorkflows != 1 {
		return true, []error{fmt.Errorf("rule file: quiWorkflows is %d, want 1", file.QuiWorkflows)}
	}
	for i, workflow := range file.Global {
		if _, err := decodeAutomationPayload(bytes.NewReader(workflow), models.GlobalRuleOwner(), instance, nil, true); err != nil {
			errs = append(errs, fmt.Errorf("global[%d]: %w", i, err))
		}
	}
	for _, part := range file.Instances {
		for i, workflow := range part.Workflows {
			if _, err := decodeAutomationPayload(bytes.NewReader(workflow), models.InstanceRuleOwner(instance.ID), instance, nil, true); err != nil {
				errs = append(errs, fmt.Errorf("instances %q workflows[%d]: %w", part.Name, i, err))
			}
		}
	}
	return true, errs
}

func TestAutomationDocsExamples(t *testing.T) {
	doc, err := os.ReadFile("../../../documentation/docs/features/automations.md")
	if err != nil {
		t.Fatal(err)
	}
	var blocks [][]byte
	root := goldmark.New().Parser().Parse(text.NewReader(doc))
	err = ast.Walk(root, func(n ast.Node, entering bool) (ast.WalkStatus, error) {
		block, ok := n.(*ast.FencedCodeBlock)
		if !entering || !ok || string(block.Language(doc)) != "json" {
			return ast.WalkContinue, nil
		}
		blocks = append(blocks, block.Lines().Value(doc))
		return ast.WalkSkipChildren, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(blocks) == 0 {
		t.Fatal("no json blocks found")
	}
	ruleFiles := 0
	for i, block := range blocks {
		ruleFile, errs := checkDocBlock(block)
		if ruleFile {
			ruleFiles++
		}
		for _, err := range errs {
			t.Errorf("json block %d:\n%s\n%v", i+1, block, err)
		}
	}
	require.Positive(t, ruleFiles, "the docs show a Rule file")
}

func TestAutomationDocsCheckEachRuleOfARuleFile(t *testing.T) {
	const good = `{"name":"Tag stalled","trackerPattern":"*","conditions":{"schemaVersion":"1","tag":{"enabled":true,"tags":["stalled"],"mode":"full","condition":{"field":"STATE","operator":"EQUAL","value":"stalled_downloading"}}}}`
	const bad = `{"name":"Typo","trackerPattern":"*","conditions":{"schemaVersion":"1","pasue":{"enabled":true}}}`
	const exportToInstance = `{"name":"Send","trackerPattern":"*","conditions":{"schemaVersion":"1","exportToInstance":{"enabled":true,"targetInstanceId":2}}}`
	tests := []struct {
		name  string
		block string
		fails int
	}{
		{name: "good_rule_file", block: `{"quiWorkflows":1,"global":[` + good + `],"instances":[{"name":"main","workflows":[` + good + `]}]}`},
		{name: "bad_instance_workflow", block: `{"quiWorkflows":1,"instances":[{"name":"main","workflows":[` + good + `,` + bad + `]}]}`, fails: 1},
		{name: "bad_global_workflow", block: `{"quiWorkflows":1,"global":[` + bad + `],"instances":[]}`, fails: 1},
		{name: "global_refuses_export_to_instance", block: `{"quiWorkflows":1,"global":[` + exportToInstance + `]}`, fails: 1},
		{name: "unknown_top_level_key", block: `{"quiWorkflows":1,"extra":[]}`, fails: 1},
		{name: "newer_version", block: `{"quiWorkflows":2,"instances":[]}`, fails: 1},
		{name: "plain_workflow", block: good},
		{name: "plain_bad_workflow", block: bad, fails: 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, errs := checkDocBlock([]byte(tt.block))
			require.Len(t, errs, tt.fails)
		})
	}
}
