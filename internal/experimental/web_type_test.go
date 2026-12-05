// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package experimental

import (
	"os"
	"regexp"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWebTypeNamesEveryKnownFeature(t *testing.T) {
	source, err := os.ReadFile("../../web/src/types/app.ts")
	require.NoError(t, err)
	declared := regexp.MustCompile(`export type ExperimentalFeature =((?:\s*\|?\s*"[^"]+")+)`).FindSubmatch(source)
	require.NotNil(t, declared, "ExperimentalFeature moved out of web/src/types/app.ts")

	quoted := regexp.MustCompile(`"([^"]+)"`).FindAllSubmatch(declared[1], -1)
	web := make([]string, 0, len(quoted))
	for _, name := range quoted {
		web = append(web, string(name[1]))
	}
	goNames := make([]string, 0, len(known))
	for _, feature := range known {
		goNames = append(goNames, string(feature))
	}
	slices.Sort(web)
	slices.Sort(goNames)
	assert.Equal(t, goNames, web, "the ExperimentalFeature type in web/src/types/app.ts lists the names of known")
}
