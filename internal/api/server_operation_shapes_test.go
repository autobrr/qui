// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"bufio"
	"bytes"
	"flag"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/api/shape/shapegen"
)

var updateOperationShapes = flag.Bool("update-operation-shapes", false, "rewrite the generated region of internal/web/swagger/openapi.yaml from the Go shapes of the handlers")

const (
	apiDescriptionFile     = "../web/swagger/openapi.yaml"
	unstatedOperationsFile = "testdata/unstated-operations.txt"
	operationShapesCommand = "go test ./internal/api -count=1 -run TestOperationShapesAreCurrent -update-operation-shapes"
)

func routedOperations(t *testing.T, router chi.Routes) []shapegen.Operation {
	t.Helper()
	ops, err := shapegen.Routed(router)
	require.NoError(t, err)
	return ops
}

func rigOperations(t *testing.T) []shapegen.Operation {
	t.Helper()
	router, err := NewServer(newPermissionRig(t).deps).Handler()
	require.NoError(t, err)
	ops := routedOperations(t, router)
	require.GreaterOrEqual(t, len(ops), 260)
	return ops
}

func statedOperations(ops []shapegen.Operation) []shapegen.Operation {
	return slices.DeleteFunc(slices.Clone(ops), func(op shapegen.Operation) bool { return op.Statement.Answer == nil })
}

func catalogKey(op shapegen.Operation) string {
	return op.Method + " " + strings.TrimPrefix(op.Route, "/api")
}

func readUnstatedOperations(t *testing.T) []string {
	t.Helper()
	file, err := os.ReadFile(unstatedOperationsFile)
	require.NoError(t, err)
	var keys []string
	scanner := bufio.NewScanner(bytes.NewReader(file))
	for scanner.Scan() {
		if line := strings.TrimSpace(scanner.Text()); line != "" {
			keys = append(keys, line)
		}
	}
	return keys
}

func TestEveryOperationStatesItsShape(t *testing.T) {
	listed := readUnstatedOperations(t)
	require.True(t, slices.IsSorted(listed), "%s is not sorted", unstatedOperationsFile)
	routed := map[string]bool{}
	for _, op := range rigOperations(t) {
		key := catalogKey(op)
		routed[key] = true
		stated := op.Statement.Answer != nil
		onList := slices.Contains(listed, key)
		switch {
		case stated && onList:
			t.Errorf("%s states its shape: delete its line from %s", key, unstatedOperationsFile)
		case !stated && !onList:
			t.Errorf("%s states no shape: give its handler a shape.IO entry and register it with handlers.Stated", key)
		}
	}
	for _, key := range listed {
		if !routed[key] {
			t.Errorf("%s in %s is not a route of qui: delete its line", key, unstatedOperationsFile)
		}
	}
}

func TestOperationShapesAreCurrent(t *testing.T) {
	file, err := os.ReadFile(apiDescriptionFile)
	require.NoError(t, err)
	description, err := shapegen.ReadDescription(file)
	require.NoError(t, err)
	set := shapegen.Derive(statedOperations(rigOperations(t)), shapegen.Qui)
	for _, problem := range description.CheckShapes(set, shapegen.KnownDifferences) {
		t.Error(problem)
	}
	region, err := shapegen.Region(set, shapegen.KnownDifferences)
	require.NoError(t, err)
	if *updateOperationShapes {
		require.NoError(t, os.WriteFile(apiDescriptionFile, description.WithRegion(region), 0o600))
		return
	}
	require.Equal(t, string(region), string(description.Region()), "the generated shapes of the API description are stale; run: %s", operationShapesCommand)
}

func TestPathEntriesPointAtTheirShapes(t *testing.T) {
	file, err := os.ReadFile(apiDescriptionFile)
	require.NoError(t, err)
	description, err := shapegen.ReadDescription(file)
	require.NoError(t, err)
	stated := statedOperations(rigOperations(t))
	require.NotEmpty(t, stated)
	for _, problem := range description.CheckPointers(shapegen.Derive(stated, shapegen.Qui), stated, shapegen.KnownDifferences) {
		t.Error(problem)
	}
}
