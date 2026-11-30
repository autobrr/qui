// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package adr

import (
	"os"
	"regexp"
	"testing"

	"github.com/stretchr/testify/require"
)

var numbered = regexp.MustCompile(`^(\d{4})-.+\.md$`)

func sharedNumbers(names []string) []string {
	first := map[string]string{}
	var clashes []string
	for _, name := range names {
		match := numbered.FindStringSubmatch(name)
		if match == nil {
			continue
		}
		if other, taken := first[match[1]]; taken {
			clashes = append(clashes, match[1]+": "+other+" and "+name)
			continue
		}
		first[match[1]] = name
	}
	return clashes
}

func TestSharedNumbersNamesBothFiles(t *testing.T) {
	got := sharedNumbers([]string{
		"0097-a.md",
		"0098-b.md",
		"0098-c.md",
		"0099-d.md",
		"README.md",
	})
	require.Equal(t, []string{"0098: 0098-b.md and 0098-c.md"}, got)
}

func TestNoTwoADRsShareANumber(t *testing.T) {
	entries, err := os.ReadDir("../../docs/adr")
	require.NoError(t, err)
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	for _, clash := range sharedNumbers(names) {
		t.Errorf("two ADRs share number %s. Give the newer one the next free number, and update each citation of it.", clash)
	}
}
