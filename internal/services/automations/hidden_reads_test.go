// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"encoding/json/v2"
	"slices"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

const (
	wholeHashV1 = "abcdef0123456789abcdef0123456789abcdef01"
	wholeHashV2 = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
)

func hiddenReadOfJSON(t *testing.T, conditions, sorting string) error {
	t.Helper()
	var parsedConditions *models.ActionConditions
	if conditions != "" {
		require.NoError(t, json.Unmarshal([]byte(conditions), &parsedConditions))
	}
	var parsedSorting *models.SortingConfig
	if sorting != "" {
		require.NoError(t, json.Unmarshal([]byte(sorting), &parsedSorting))
	}
	return HiddenReadError(parsedConditions, parsedSorting)
}

func pauseWhen(condition string) string {
	return `{"schemaVersion":"1","pause":{"enabled":true,"condition":` + condition + `}}`
}

func TestHiddenReadErrorRefusesARuleThatTestsAHiddenValue(t *testing.T) {
	t.Parallel()
	const (
		noComment   = "cannot test COMMENT"
		noMagnet    = "cannot test MAGNET_URI"
		wholeHash   = "only with EQUAL or NOT_EQUAL and a whole torrent hash"
		wholeDomain = "only with EQUAL or NOT_EQUAL and a tracker domain"
		noSort      = "cannot sort or score by"
		hashInPlace = "can hold a torrent hash only as the value of a HASH"
	)

	for _, tc := range []struct {
		name, conditions, sorting, refusal string
	}{
		{"a part of a comment", pauseWhen(`{"field":"COMMENT","operator":"CONTAINS","value":"torrentid=345"}`), "", noComment},
		{"an equal comment", pauseWhen(`{"field":"COMMENT","operator":"EQUAL","value":"x"}`), "", noComment},
		{"a part of a magnet link", `{"schemaVersion":"1","tags":[{"enabled":true,"tags":["t"],"condition":{"field":"MAGNET_URI","operator":"CONTAINS","value":"btih:a"}}]}`, "", noMagnet},
		{"the start of a hash", pauseWhen(`{"field":"HASH","operator":"STARTS_WITH","value":"ab"}`), "", wholeHash},
		{"a hash by a pattern", pauseWhen(`{"field":"HASH","operator":"MATCHES","value":"^[0-7]"}`), "", wholeHash},
		{"a hash one digit short", pauseWhen(`{"field":"HASH","operator":"EQUAL","value":"` + wholeHashV1[:39] + `"}`), "", wholeHash},
		{"a whole hash as a regex", pauseWhen(`{"field":"HASH","operator":"EQUAL","regex":true,"value":"` + wholeHashV1 + `"}`), "", wholeHash},
		{"a whole hash that a torrent contains", pauseWhen(`{"field":"INFOHASH_V1","operator":"CONTAINS","value":"` + wholeHashV1 + `"}`), "", wholeHash},
		{"a hash inside two groups", pauseWhen(`{"operator":"AND","conditions":[{"field":"NAME","operator":"CONTAINS","value":"x"},{"operator":"OR","conditions":[{"field":"INFOHASH_V2","operator":"STARTS_WITH","value":"a"}]}]}`), "", wholeHash},
		{"a hash in the condition of a delete", `{"schemaVersion":"1","delete":{"enabled":true,"mode":"delete","condition":{"field":"HASH","operator":"ENDS_WITH","value":"01"}}}`, "", wholeHash},
		{"a part of an announce link", pauseWhen(`{"field":"TRACKER","operator":"CONTAINS","value":"passkey"}`), "", wholeDomain},
		{"an announce link by a pattern", pauseWhen(`{"field":"TRACKERS","operator":"MATCHES","value":"announce/a"}`), "", wholeDomain},
		{"a tracker domain as a regex", pauseWhen(`{"field":"TRACKER","operator":"EQUAL","regex":true,"value":"tracker.example.invalid"}`), "", wholeDomain},
		{"a sort by the hash", pauseWhen(`{"field":"NAME","operator":"CONTAINS","value":"x"}`), `{"schemaVersion":"1","type":"simple","direction":"ASC","field":"HASH"}`, noSort + " HASH"},
		{"a sort by the announce link", "", `{"schemaVersion":"1","type":"simple","direction":"ASC","field":"TRACKER"}`, noSort + " TRACKER"},
		{"a score from the comment", "", `{"schemaVersion":"1","type":"score","direction":"DESC","scoreRules":[{"type":"field_multiplier","fieldMultiplier":{"field":"COMMENT","multiplier":1}}]}`, noSort + " COMMENT"},
		{"a score for a hash pattern", "", `{"schemaVersion":"1","type":"score","direction":"DESC","scoreRules":[{"type":"conditional","conditional":{"score":8,"condition":{"field":"HASH","operator":"MATCHES","value":"^[89a-f]"}}}]}`, wholeHash},
		{"a score for a comment", "", `{"schemaVersion":"1","type":"score","direction":"DESC","scoreRules":[{"type":"conditional","conditional":{"score":8,"condition":{"field":"COMMENT","operator":"CONTAINS","value":"id=1"}}}]}`, noComment},
		{"a name that is a hash", pauseWhen(`{"field":"NAME","operator":"EQUAL","value":"` + wholeHashV1 + `"}`), "", hashInPlace},
		{"a name with a hash in a pattern", pauseWhen(`{"field":"NAME","operator":"MATCHES","value":"^[0-7]|` + wholeHashV1 + `"}`), "", hashInPlace},
		{"a tag that is a hash", `{"schemaVersion":"1","tags":[{"enabled":true,"tags":["` + wholeHashV2 + `"],"condition":{"field":"NAME","operator":"CONTAINS","value":"x"}}]}`, "", hashInPlace},
		{"a category that is a hash", `{"schemaVersion":"1","category":{"enabled":true,"category":"` + wholeHashV1 + `","condition":{"field":"NAME","operator":"CONTAINS","value":"x"}}}`, "", hashInPlace},
		{"a hash as a constant of a path template", `{"schemaVersion":"1","move":{"enabled":true,"path":"/data/{{slice \"` + wholeHashV1 + `\" 0 20}}","condition":{"field":"NAME","operator":"CONTAINS","value":"x"}}}`, "", hashInPlace},
		{"a hash as the group of a condition", pauseWhen(`{"field":"GROUP_SIZE","operator":"GREATER_THAN","value":"1","groupId":"` + wholeHashV1 + `"}`), "", hashInPlace},
		{"a hash with a digit joined in a hash condition", pauseWhen(`{"field":"HASH","operator":"EQUAL","value":"` + wholeHashV1 + `0"}`), "", wholeHash},

		{"a whole v1 hash", pauseWhen(`{"field":"HASH","operator":"EQUAL","value":"` + wholeHashV1 + `"}`), "", ""},
		{"each torrent but one v2 hash", pauseWhen(`{"field":"INFOHASH_V2","operator":"NOT_EQUAL","value":"` + wholeHashV2 + `"}`), "", ""},
		{"a tracker domain", pauseWhen(`{"field":"TRACKER","operator":"EQUAL","value":"tracker.example.invalid"}`), "", ""},
		{"a tracker message", pauseWhen(`{"field":"TRACKER_MESSAGE","operator":"CONTAINS","value":"unregistered"}`), "", ""},
		{"a name and a sort by size", pauseWhen(`{"field":"NAME","operator":"MATCHES","value":"^Show"}`), `{"schemaVersion":"1","type":"simple","direction":"ASC","field":"SIZE"}`, ""},
		{"no conditions and no sorting", "", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := hiddenReadOfJSON(t, tc.conditions, tc.sorting)
			if tc.refusal == "" {
				require.NoError(t, err)
				return
			}
			require.ErrorContains(t, err, tc.refusal)
			require.ErrorContains(t, err, doThisInQui)
		})
	}
}

func TestHiddenReadErrorRefusesAPathTemplateThatShowsAHash(t *testing.T) {
	t.Parallel()
	const onlyShown = "can use only .Name, .Category, .Tracker, .CategorySavePath, .DefaultSavePath, .CurrentSavePath"

	for _, tc := range []struct {
		name, path, refusal string
	}{
		{"the hash", "/data/{{.Hash}}", onlyShown},
		{"one digit of the hash", "/data/{{slice .Hash 0 1}}", onlyShown},
		{"the isolation folder", "/data/{{.IsolationFolderName}}", onlyShown},
		{"the whole data", "/data/{{.}}", onlyShown},
		{"the whole data as text", `/data/{{printf "%v" .}}`, onlyShown},
		{"the hash by its key", `/data/{{index . "Hash"}}`, onlyShown},
		{"the hash through a variable", "{{$all := .}}/data/{{$all.Hash}}", onlyShown},
		{"the hash through the root variable", "/data/{{$.Hash}}", onlyShown},
		{"the hash inside with", "{{with .}}/data/{{.Hash}}{{end}}", onlyShown},
		{"the hash inside range", "{{range $key, $value := .}}/{{$value}}{{end}}", onlyShown},
		{"the hash in a chain", "/data/{{(.).Hash}}", onlyShown},
		{"the hash under a condition", `/data/{{if eq (slice .Hash 0 1) "a"}}low{{else}}high{{end}}`, onlyShown},
		{"the hash in a template that takes the place of the path", `{{define "movePath"}}/data/{{.Hash}}{{end}}`, onlyShown},
		{"the hash in a template of its own", `{{define "other"}}{{.Hash}}{{end}}/data/{{template "other" .}}`, onlyShown},
		{"a template that does not parse", "/data/{{.Name", "cannot read it as a template"},

		{"the name and the category", "/data/{{.Category}}/{{sanitize .Name}}", ""},
		{"a category path or the default", "{{if .CategorySavePath}}{{.CategorySavePath}}{{else}}{{.DefaultSavePath}}{{end}}/{{.Tracker}}", ""},
		{"a part of the name", "/data/{{slice .Name 0 1}}", ""},
		{"no template", "/data/movies", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			quoted, err := json.Marshal(tc.path)
			require.NoError(t, err)
			for action, conditions := range map[string]string{
				"move":     `{"schemaVersion":"1","move":{"enabled":true,"path":` + string(quoted) + `}}`,
				"export":   `{"schemaVersion":"1","exportToInstance":{"enabled":true,"targetInstanceId":2,"savePath":` + string(quoted) + `}}`,
				"transfer": `{"schemaVersion":"1","transferToInstance":{"enabled":true,"targetInstanceId":2,"savePath":` + string(quoted) + `}}`,
			} {
				err := hiddenReadOfJSON(t, conditions, "")
				if tc.refusal == "" {
					require.NoError(t, err, action)
					continue
				}
				require.ErrorContains(t, err, tc.refusal, action)
			}
		})
	}
}

func TestEachPathTemplateVariableIsShownOrHidden(t *testing.T) {
	t.Parallel()
	hidden := []string{"Hash", "IsolationFolderName"}
	data := pathTemplateData(qbt.Torrent{Hash: wholeHashV1, Name: "Show", Category: "tv"}, "tracker", &EvalContext{CategorySavePaths: map[string]string{"tv": "/data/tv", "": "/data"}})
	data[currentSavePathVariable] = "/data/tv"

	for variable := range data {
		path := "/data/{{." + variable + "}}"
		err := HiddenReadError(&models.ActionConditions{Move: &models.MoveAction{Enabled: true, Path: path}}, nil)
		if slices.Contains(hidden, variable) {
			require.Error(t, err, "%s holds the hash", variable)
			continue
		}
		require.NoError(t, err, "%s is new: add it to the variables that a rule from an MCP client can use, or to the hidden ones here", variable)
		rendered, err := executePathTemplate(path, data)
		require.NoError(t, err)
		require.NotContains(t, rendered, wholeHashV1[:8], "%s shows a part of the hash", variable)
	}
	for _, variable := range hidden {
		require.Contains(t, data, variable)
		rendered, err := executePathTemplate("{{."+variable+"}}", data)
		require.NoError(t, err)
		require.Contains(t, rendered, wholeHashV1[:8], "%s holds no hash now, so a rule from an MCP client can use it", variable)
	}
}
