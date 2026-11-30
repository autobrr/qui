// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"encoding/json/v2"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/externalprograms"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

type everyTorrentIsAHelper struct {
	asked []string
}

func (h *everyTorrentIsAHelper) IsHelper(_ int, hash string) bool {
	h.asked = append(h.asked, hash)
	return true
}

func TestAnExternalProgramRunFindsItsTorrentByAnUppercaseHash(t *testing.T) {
	stored := strings.Repeat("ab", 20)
	stub := qbtstub.New(t, t.TempDir())
	stub.Add(qbtstub.Torrent{Hash: stored, Name: "Example.Show.S01.1080p.WEB-DL-GRP"})

	helpers := &everyTorrentIsAHelper{}
	rig := newPermissionRig(t, func(deps *Dependencies) {
		deps.ExternalProgramService = externalprograms.NewService(deps.ExternalProgramStore, nil, nil)
		deps.ExternalProgramService.SetHelperTorrents(helpers)
	})
	instance, err := rig.deps.InstanceStore.Create(t.Context(), "seedbox", stub.URL, "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	program, err := rig.deps.ExternalProgramStore.Create(t.Context(), &models.ExternalProgramCreate{
		Name: "recorder", Path: "/opt/recorder", Enabled: true,
	})
	require.NoError(t, err)

	asked := strings.ToUpper(stored)
	unknown := strings.Repeat("cd", 20)
	status, body := rig.sendBody(t, http.MethodPost, "/api/external-programs/execute", "", rig.sessionCookie(t),
		`{"program_id":`+strconv.Itoa(program.ID)+`,"instance_id":`+strconv.Itoa(instance.ID)+`,"hashes":["`+asked+`","`+unknown+`"]}`)
	require.Equal(t, http.StatusOK, status, body)

	var response struct {
		Results []map[string]any `json:"results"`
	}
	require.NoError(t, json.Unmarshal([]byte(body), &response))
	require.Equal(t, []map[string]any{
		{"hash": asked, "success": false, "error": "not started: qui added this torrent for a Transfer or a Share"},
		{"hash": unknown, "success": false, "error": "Torrent with hash " + unknown + " not found"},
	}, response.Results)
	require.Equal(t, []string{stored}, helpers.asked)
}

type executeResult struct {
	Hash    string `json:"hash"`
	Success bool   `json:"success"`
	Message string `json:"message"`
	Error   string `json:"error"`
}

type oneHelperTorrent string

func (h oneHelperTorrent) IsHelper(_ int, hash string) bool { return hash == string(h) }

func (h oneHelperTorrent) HelperKinds(int) map[string]string {
	return map[string]string{string(h): "transfer"}
}

func TestAnExternalProgramRunReadsTwoChangeOnlySyncsAndFindsEachTorrentByAnyHash(t *testing.T) {
	recorderRuns := runtime.GOOS != "windows"
	var (
		listed  = strings.Repeat("a1", 20)
		added   = strings.Repeat("b2", 20)
		hybrid  = strings.Repeat("c3", 20)
		v2      = strings.Repeat("d4", 32)
		helper  = strings.Repeat("e5", 20)
		unknown = strings.Repeat("f6", 20)
	)
	dir := t.TempDir()
	stub := qbtstub.New(t, t.TempDir())
	stub.Add(qbtstub.Torrent{Hash: listed, Name: "Quiet.Harbor.2024.1080p.WEB-DL-GRP", SavePath: filepath.Join(dir, "old")})

	rig := newPermissionRig(t, func(deps *Dependencies) {
		deps.ExternalProgramService = externalprograms.NewService(deps.ExternalProgramStore, nil, nil)
		deps.ExternalProgramService.SetHelperTorrents(oneHelperTorrent(helper))
		deps.SyncManager.SetHelperTorrents(oneHelperTorrent(helper))
	})
	instance, err := rig.deps.InstanceStore.Create(t.Context(), "seedbox", stub.URL, "admin", "secret", nil, nil, false, nil)
	require.NoError(t, err)
	script := filepath.Join(dir, "record.sh")
	ran := filepath.Join(dir, "ran")
	//nolint:gosec // G306: the test runs this script, so it must be executable
	require.NoError(t, os.WriteFile(script, []byte("#!/bin/sh\necho \"$1 $2\" >> \""+ran+"\"\n"), 0o700))
	program, err := rig.deps.ExternalProgramStore.Create(t.Context(), &models.ExternalProgramCreate{
		Name: "recorder", Path: script, ArgsTemplate: "{hash} {save_path}", Enabled: true,
	})
	require.NoError(t, err)

	execute := func(hashes ...string) []executeResult {
		t.Helper()
		ids, err := json.Marshal(hashes)
		require.NoError(t, err)
		status, body := rig.sendBody(t, http.MethodPost, "/api/external-programs/execute", "", rig.sessionCookie(t),
			`{"program_id":`+strconv.Itoa(program.ID)+`,"instance_id":`+strconv.Itoa(instance.ID)+`,"hashes":`+string(ids)+`}`)
		require.Equal(t, http.StatusOK, status, body)
		var response struct {
			Results []executeResult `json:"results"`
		}
		require.NoError(t, json.Unmarshal([]byte(body), &response))
		return response.Results
	}
	const initiated = "Program execution initiated"
	session := []string{"auth/login", "app/webapiVersion"}
	require.Equal(t, []executeResult{{Hash: listed, Success: true, Message: initiated}}, execute(listed))
	if recorderRuns {
		require.Eventually(t, func() bool { _, err := os.Stat(ran); return err == nil }, 5*time.Second, 10*time.Millisecond)
		require.NoError(t, os.Remove(ran))
	}
	require.Eventually(t, func() bool { return stub.Calls("torrents/info") > 0 }, 5*time.Second, 10*time.Millisecond, "the Tracker health pass of the new client ends before the measured run")

	stub.Edit(listed, func(torrent *qbtstub.Torrent) { torrent.SavePath = filepath.Join(dir, "new") })
	stub.Add(qbtstub.Torrent{Hash: added, Name: "Amber.Fields.2023.2160p.WEB-DL-GRP", SavePath: filepath.Join(dir, "added")})
	stub.Add(qbtstub.Torrent{Hash: hybrid, InfohashV1: hybrid, InfohashV2: v2, Name: "Still.Water.2022.1080p.BluRay-GRP", SavePath: filepath.Join(dir, "hybrid")})
	stub.Add(qbtstub.Torrent{Hash: helper, Name: "Copper.Lane.2021.720p.WEB-DL-GRP", SavePath: filepath.Join(dir, "helper"), Tags: []string{"qui-transfer"}})
	requests, syncs, lists := stub.RequestsWithout(session...), stub.Calls("sync/maindata"), stub.Calls("torrents/info")

	results := execute(listed, added, v2, helper, unknown)

	require.Equal(t, 2, stub.Calls("sync/maindata")-syncs, "a run brings the Sync snapshot up to date with two change-only syncs")
	require.Equal(t, 2, stub.RequestsWithout(session...)-requests, "a run sends no other request to read torrents")
	require.Equal(t, lists, stub.Calls("torrents/info"), "a run never asks for the full torrent list")
	require.Equal(t, []executeResult{
		{Hash: listed, Success: true, Message: initiated},
		{Hash: added, Success: true, Message: initiated},
		{Hash: v2, Success: true, Message: initiated},
		{Hash: helper, Error: "not started: qui added this torrent for a Transfer or a Share"},
		{Hash: unknown, Error: "Torrent with hash " + unknown + " not found"},
	}, results)
	if !recorderRuns {
		t.Skip("the recorder program that reports the save path is a POSIX shell script")
	}

	want := []string{
		listed + " " + filepath.Join(dir, "new"),
		added + " " + filepath.Join(dir, "added"),
		hybrid + " " + filepath.Join(dir, "hybrid"),
	}
	require.Eventually(t, func() bool {
		data, err := os.ReadFile(ran)
		return err == nil && len(strings.Fields(string(data))) == 2*len(want)
	}, 5*time.Second, 10*time.Millisecond)
	data, err := os.ReadFile(ran)
	require.NoError(t, err)
	require.ElementsMatch(t, want, strings.Split(strings.TrimSpace(string(data)), "\n"))
}
