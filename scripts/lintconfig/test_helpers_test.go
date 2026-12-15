// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package lintconfig

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"gopkg.in/yaml.v3"
)

type golangciConfig struct {
	Linters struct {
		Settings struct {
			Depguard struct {
				Rules map[string]struct {
					Files []string `yaml:"files"`
				} `yaml:"rules"`
			} `yaml:"depguard"`
		} `yaml:"settings"`
		Exclusions struct {
			Rules []struct {
				Path    string   `yaml:"path"`
				Text    string   `yaml:"text"`
				Linters []string `yaml:"linters"`
			} `yaml:"rules"`
		} `yaml:"exclusions"`
	} `yaml:"linters"`
}

var (
	depguardHelpers = regexp.MustCompile(`^!\*\*/internal/testutil/\{([a-z0-9,]+)\}/\*\.go$`)
	g204Helpers     = regexp.MustCompile(`^\^internal/testutil/\(\(([a-z0-9|]+)\)/\)\?`)
)

func loadGolangci(t *testing.T) golangciConfig {
	t.Helper()
	source, err := os.ReadFile(filepath.Join("..", "..", ".golangci.yml"))
	require.NoError(t, err)
	var config golangciConfig
	require.NoError(t, yaml.Unmarshal(source, &config))
	return config
}

func depguardTestHelpers(t *testing.T, config golangciConfig) []string {
	t.Helper()
	rule, ok := config.Linters.Settings.Depguard.Rules["test-helpers-stay-in-tests"]
	require.True(t, ok, ".golangci.yml lost the depguard rule test-helpers-stay-in-tests")
	for _, file := range rule.Files {
		if match := depguardHelpers.FindStringSubmatch(file); match != nil {
			return strings.Split(match[1], ",")
		}
	}
	require.Fail(t, "test-helpers-stay-in-tests lost its !**/internal/testutil/{...}/*.go entry")
	return nil
}

func g204TestHelpers(t *testing.T, config golangciConfig) []string {
	t.Helper()
	for _, rule := range config.Linters.Exclusions.Rules {
		if rule.Text != "^G204:" || !slices.Contains(rule.Linters, "gosec") {
			continue
		}
		if match := g204Helpers.FindStringSubmatch(rule.Path); match != nil {
			return strings.Split(match[1], "|")
		}
	}
	require.Fail(t, ".golangci.yml lost the gosec G204 exclusion for internal/testutil")
	return nil
}

func TestTestOnlyHelpersMatchBetweenG204AndDepguard(t *testing.T) {
	config := loadGolangci(t)
	depguard := depguardTestHelpers(t, config)
	g204 := g204TestHelpers(t, config)
	slices.Sort(depguard)
	slices.Sort(g204)
	require.Equal(t, depguard, g204,
		"the test-only packages under internal/testutil differ between the depguard rule test-helpers-stay-in-tests and the gosec G204 exclusion in .golangci.yml: add a package that only tests import to both lists")
	for _, name := range depguard {
		info, err := os.Stat(filepath.Join("..", "..", "internal", "testutil", name))
		require.NoError(t, err, "internal/testutil/%s is in both lists of .golangci.yml but does not exist: remove it from both", name)
		require.True(t, info.IsDir())
	}
}
