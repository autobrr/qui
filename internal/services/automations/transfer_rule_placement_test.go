// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"encoding/json/v2"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/transfer"
)

func TestTransferToInstanceTakesTheLabelsOfTheSourceInTheDryRunAndTheRun(t *testing.T) {
	svc, _, runner, instanceIDs := transferRig(t, snapshotTorrent)
	rules := []*models.Automation{transferRule(1, instanceIDs[1], models.TransferToInstanceAction{
		CategoryFromSource: true, TagsFromSource: true, Tags: []string{"handover"},
	})}
	want := transfer.PlacementRequest{Category: transfer.FromSource(), TagsFromSource: true, Tags: []string{"handover"}}

	_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, true)
	require.NoError(t, err)
	require.Len(t, runner.previews, 1)
	require.Equal(t, want, runner.previews[0].Placement)

	_, err = svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
	require.NoError(t, err)
	require.Len(t, runner.started, 1)
	require.Equal(t, runner.previews[0], runner.started[0], "the dry run asks for the Transfer that the run starts")
}

func TestTransferToInstanceAsksForTheSavePathOfTheSource(t *testing.T) {
	for _, tc := range []struct {
		name     string
		savePath string
		action   models.TransferToInstanceAction
		want     transfer.Part
	}{
		{name: "the choice", action: models.TransferToInstanceAction{SavePathFromSource: true}, want: transfer.FromSource()},
		{name: "a template of the save path of the torrent", action: models.TransferToInstanceAction{SavePath: "{{ .CurrentSavePath }}"}, want: transfer.FromSource()},
		{name: "the same template with a slash", action: models.TransferToInstanceAction{SavePath: "{{ .CurrentSavePath }}/"}, want: transfer.FromSource()},
		{name: "a fixed path that equals the save path of the torrent", action: models.TransferToInstanceAction{SavePath: "/data"}, want: transfer.Given("/data")},
		{name: "a template of a folder below it", action: models.TransferToInstanceAction{SavePath: "{{ .CurrentSavePath }}/moved"}, want: transfer.Given("/data/moved")},
		{name: "a fixed path that names the variable", savePath: "/data/CurrentSavePath",
			action: models.TransferToInstanceAction{SavePath: "/data/CurrentSavePath"}, want: transfer.Given("/data/CurrentSavePath")},
		{name: "a template with a brace in a quoted string", action: models.TransferToInstanceAction{SavePath: `{{ and "}" .CurrentSavePath }}`}, want: transfer.FromSource()},
		{name: "a template with a brace in a raw string", action: models.TransferToInstanceAction{SavePath: "{{ and `}` .CurrentSavePath }}"}, want: transfer.FromSource()},
		{name: "a template that does not print the variable", action: models.TransferToInstanceAction{SavePath: `{{ if .CurrentSavePath }}/data{{ end }}`}, want: transfer.Given("/data")},
		{name: "a template with a backslash on a POSIX path", action: models.TransferToInstanceAction{SavePath: `{{ .CurrentSavePath }}\`}, want: transfer.Given(`/data\`)},
		{name: "a template with a backslash on a Windows path", savePath: `D:\Data`, action: models.TransferToInstanceAction{SavePath: `{{ .CurrentSavePath }}\`}, want: transfer.FromSource()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			torrents := snapshotTorrent
			if tc.savePath != "" {
				at, err := json.Marshal(tc.savePath)
				require.NoError(t, err)
				torrents = strings.Replace(torrents, `"save_path":"/data"`, `"save_path":`+string(at), 1)
			}
			svc, _, runner, instanceIDs := transferRig(t, torrents)
			rules := []*models.Automation{transferRule(1, instanceIDs[1], tc.action)}

			_, err := svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, true)
			require.NoError(t, err)
			require.Len(t, runner.previews, 1)
			require.Equal(t, tc.want, runner.previews[0].Placement.SavePath)

			_, err = svc.applyRulesForInstance(t.Context(), instanceIDs[0], true, rules, false)
			require.NoError(t, err)
			require.Len(t, runner.started, 1)
			require.Equal(t, runner.previews[0], runner.started[0], "the dry run asks for the Transfer that the run starts")
		})
	}
}
