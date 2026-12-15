// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestTorrentCreatorQueuesLocalVariantsOnOlderQBittorrent(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "release")
	require.NoError(t, os.Mkdir(source, 0o700))
	contents := strings.Repeat("release content\n", 5000)
	require.NoError(t, os.WriteFile(filepath.Join(source, "feature.mkv"), []byte(contents), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(source, "sample.mkv"), []byte("sample"), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(source, "note.txt"), []byte("notes"), 0o600))

	client := qbtstub.New(t, dir)
	client.WebAPIVersion = "2.10.4"
	started := make(chan struct{})
	release := make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	firstAdd := sync.OnceFunc(func() {
		close(started)
		<-release
	})
	client.OnAdd = func(string) { firstAdd() }
	rig, path, cookie := creatorTestRig(t, client.URL, false)
	t.Cleanup(unblock)

	const first = "https://one.example.invalid/passkey-one/announce"
	const second = "https://two.example.invalid/announce?key=passkey-two"
	output := filepath.Join(dir, "output.torrent")
	taskID := creatorSubmit(t, rig, path, cookie, map[string]any{
		"sourcePath": source, "sourceHost": "qui", "torrentFilePath": output, "private": true, "format": "v1",
		"trackerTargets":  []map[string]string{{"announceURL": first, "source": "ONE"}, {"announceURL": second, "source": "TWO"}},
		"excludePatterns": []string{"sample*", "*.txt"},
		"name":            "renamed", "noDate": true, "noCreator": true, "entropy": true,
		"maxPieceLength": 32768,
	})
	select {
	case <-started:
	case <-time.After(10 * time.Second):
		unblock()
		t.Fatalf("created torrent was not sent to qBittorrent: %+v", creatorStatus(t, rig, path, cookie, taskID))
	}

	queuedID := creatorSubmit(t, rig, path, cookie, map[string]any{
		"sourcePath": source, "sourceHost": "qui", "startSeeding": false, "includePatterns": []string{"*.mkv"},
	})
	require.Equal(t, "Queued", creatorStatus(t, rig, path, cookie, queuedID).Status)
	code, body := rig.send(t, http.MethodGet, path+"/count", "", cookie)
	require.Equal(t, http.StatusOK, code, body)
	require.JSONEq(t, `{"count":2}`, body)
	unblock()
	result := creatorFinished(t, rig, path, cookie, taskID)
	require.Equal(t, "mkbrr", result.Engine)
	require.Empty(t, result.Warnings)
	require.Len(t, result.Artifacts, 2)
	require.Equal(t, []string{"one.example.invalid"}, result.Artifacts[0].TrackerHosts)
	require.Equal(t, []string{"two.example.invalid"}, result.Artifacts[1].TrackerHosts)
	code, body = rig.send(t, http.MethodGet, path+"/status", "", cookie)
	require.Equal(t, http.StatusOK, code, body)
	require.NotContains(t, body, "passkey-one")
	require.NotContains(t, body, "passkey-two")
	require.Contains(t, body, taskID)
	require.Contains(t, body, queuedID)

	query := path + "/" + taskID + "/file"
	code, body = rig.send(t, http.MethodGet, query, "", cookie)
	require.Equal(t, http.StatusBadRequest, code, body)
	var infos [2]metainfo.Info
	for i, announce := range []string{first, second} {
		mi, info, raw := creatorDownload(t, rig, query+fmt.Sprintf("?artifact=%d", i), cookie)
		require.Equal(t, announce, mi.Announce)
		require.Empty(t, mi.AnnounceList)
		require.Empty(t, mi.CreatedBy)
		require.Zero(t, mi.CreationDate)
		require.Equal(t, "renamed", info.Name)
		require.Equal(t, []string{"feature.mkv"}, info.Files[0].Path)
		require.Len(t, info.Files, 1)
		require.True(t, *info.Private)
		require.EqualValues(t, 32768, info.PieceLength)
		require.Equal(t, []string{"ONE", "TWO"}[i], info.Source)
		var dictionary map[string]any
		require.NoError(t, bencode.Unmarshal(mi.InfoBytes, &dictionary))
		require.Len(t, dictionary["entropy"], 64)
		stored, err := os.ReadFile(result.Artifacts[i].FilePath)
		require.NoError(t, err)
		require.Equal(t, []byte(raw), stored)
		infos[i] = info
	}
	require.Equal(t, infos[0].Pieces, infos[1].Pieces)
	require.Equal(t, source, client.LastParams("torrents/add").Get("savepath"))
	require.Equal(t, "NoSubfolder", client.LastParams("torrents/add").Get("contentLayout"))
	require.Equal(t, "true", client.LastParams("torrents/add").Get("skip_checking"))
	require.Equal(t, "false", client.LastParams("torrents/add").Get("paused"))
	torrents, err := rig.deps.SyncManager.GetTorrentRefsFresh(t.Context(), 1, qbittorrent.TorrentRefFilter{})
	require.NoError(t, err)
	require.Len(t, torrents, 2)
	for _, torrent := range torrents {
		require.Equal(t, source, torrent.SavePath)
		require.NotEqual(t, "missingFiles", string(torrent.State))
	}

	creatorFinished(t, rig, path, cookie, queuedID)
	_, queued, _ := creatorDownload(t, rig, path+"/"+queuedID+"/file", cookie)
	require.EqualValues(t, 32768, queued.PieceLength)
	require.Len(t, queued.Files, 2)
	code, body = rig.send(t, http.MethodDelete, path+"/"+taskID, "", cookie)
	require.Equal(t, http.StatusOK, code, body)
	code, body = rig.send(t, http.MethodGet, query+"?artifact=0", "", cookie)
	require.Equal(t, http.StatusNotFound, code, body)
	missing, err := json.Marshal(map[string]string{"sourcePath": filepath.Join(dir, "missing")})
	require.NoError(t, err)
	code, body = rig.sendBody(t, http.MethodPost, path, "", cookie, string(missing))
	require.Equal(t, http.StatusBadRequest, code, body)
	require.Contains(t, body, "source path on the qui host")
	require.Contains(t, body, "upgrade qBittorrent")

	invalidPath, err := json.Marshal(map[string]any{
		"sourcePath": source, "sourceHost": "qui", "torrentFilePath": dir + string(filepath.Separator),
		"trackers": []string{first, second}, "trackerMode": "individual",
	})
	require.NoError(t, err)
	code, body = rig.sendBody(t, http.MethodPost, path, "", cookie, string(invalidPath))
	require.Equal(t, http.StatusBadRequest, code, body)
	require.Contains(t, body, "must include a filename")
}

func TestTorrentCreatorSharesPieceSizeAcrossSeparateTorrents(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte(strings.Repeat("feature\n", 50<<10)), 0o600))
	earlier := time.Now().Add(-time.Minute)
	require.NoError(t, os.Chtimes(source, earlier, earlier))
	rig, path, cookie := creatorTestRig(t, qbtstub.New(t, dir).URL, false)

	hosts := []string{"portugas.org", "hdbits.org", "onlyencodes.cc"}
	for _, tc := range []struct {
		name     string
		existing int
		options  map[string]any
		size     int64
		reused   bool
	}{
		{name: "compatible size", size: 64 << 10},
		{name: "explicit size", options: map[string]any{"pieceSize": 256 << 10}, size: 256 << 10},
		{name: "existing torrent", existing: 2 << 20, size: 2 << 20, reused: true},
		{name: "existing torrent above the maximum", existing: 2 << 20, options: map[string]any{"maxPieceLength": 128 << 10}, size: 64 << 10},
	} {
		for _, mode := range []string{"auto", "individual"} {
			t.Run(tc.name+" "+mode, func(t *testing.T) {
				selected := make([]map[string]string, len(hosts))
				for i, host := range hosts {
					selected[i] = map[string]string{"announceURL": "https://" + host, "source": host}
					if mode == "individual" {
						selected[i]["source"] = "shared"
					}
				}
				request := map[string]any{"sourcePath": source, "sourceHost": "qui", "startSeeding": false}
				if tc.existing != 0 {
					request["pieceSize"], request["torrentFilePath"] = tc.existing, source+".torrent"
					creatorFinished(t, rig, path, cookie, creatorSubmit(t, rig, path, cookie, request))
					t.Cleanup(func() { _ = os.Remove(source + ".torrent") })
					delete(request, "pieceSize")
					delete(request, "torrentFilePath")
				}
				request["trackerTargets"], request["trackerMode"] = selected, mode
				maps.Copy(request, tc.options)
				taskID := creatorSubmit(t, rig, path, cookie, request)
				result := creatorFinished(t, rig, path, cookie, taskID)
				require.Len(t, result.Artifacts, len(hosts))
				for i, host := range hosts {
					require.Equal(t, []string{host}, result.Artifacts[i].TrackerHosts)
					require.Equal(t, tc.reused, result.Artifacts[i].Reused)
					_, info, _ := creatorDownload(t, rig, fmt.Sprintf("%s/%s/file?artifact=%d", path, taskID, i), cookie)
					require.Equal(t, selected[i]["source"], info.Source)
					require.Equal(t, tc.size, info.PieceLength)
				}
			})
		}
	}
}

func TestTorrentCreatorHashesFolderChangedAfterSidecar(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "release")
	require.NoError(t, os.Mkdir(source, 0o700))
	earlier := time.Now().Add(-time.Minute)
	write := func(name, letter string) {
		file := filepath.Join(source, name)
		require.NoError(t, os.WriteFile(file, []byte(strings.Repeat(letter, 20<<10)), 0o600))
		require.NoError(t, os.Chtimes(file, earlier, earlier))
	}
	write("a.mkv", "a")
	write("b.mkv", "b")
	rig, path, cookie := creatorTestRig(t, qbtstub.New(t, dir).URL, false)
	request := map[string]any{"sourcePath": source, "sourceHost": "qui", "startSeeding": false, "torrentFilePath": source + ".torrent"}
	creatorFinished(t, rig, path, cookie, creatorSubmit(t, rig, path, cookie, request))
	delete(request, "torrentFilePath")
	require.True(t, creatorFinished(t, rig, path, cookie, creatorSubmit(t, rig, path, cookie, request)).Artifacts[0].Reused)

	write("b.mkv", "c")
	later := time.Now().Add(time.Hour)
	require.NoError(t, os.Chtimes(filepath.Join(source, "b.mkv"), later, later))
	taskID := creatorSubmit(t, rig, path, cookie, request)
	require.False(t, creatorFinished(t, rig, path, cookie, taskID).Artifacts[0].Reused)
	_, info, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", cookie)
	contents := []byte(strings.Repeat("a", 20<<10) + strings.Repeat("c", 20<<10))
	require.Equal(t, append(metainfo.HashBytes(contents[:info.PieceLength]).Bytes(), metainfo.HashBytes(contents[info.PieceLength:]).Bytes()...), info.Pieces)
}

func TestTorrentCreatorPreservesQBittorrentFallback(t *testing.T) {
	source := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(source, "feature.mkv"), []byte("feature"), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(source, "notes.txt"), []byte("notes"), 0o600))
	add := make(chan url.Values, 1)
	var statusFails atomic.Bool
	client := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body string
		switch r.URL.Path {
		case "/api/v2/auth/login":
			body = "Ok."
		case "/api/v2/app/webapiVersion":
			body = "2.16.0"
		case "/api/v2/app/version":
			body = "v5.2.0"
		case "/api/v2/sync/maindata":
			body = `{"rid":1,"full_update":true}`
		case "/api/v2/torrentcreator/addTask":
			if err := r.ParseForm(); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			add <- r.PostForm
			body = `{"taskID":"remote"}`
		case "/api/v2/torrentcreator/status":
			if statusFails.Load() {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			body = `{"taskID":"remote","status":"Failed","timeAdded":"Mon Sep 7 08:00:00 2020","errorMessage":"Cannot write output for https://tracker.example.invalid/test-credential/announce"}`
			if r.URL.Query().Get("taskID") == "" {
				body = `{"taskID":"outside-old","status":"Finished","timeAdded":"Mon Sep 7 08:00:00 2020"},` +
					`{"taskID":"outside-new","status":"Finished","timeAdded":"Tue Dec 1 08:00:00 2099"},` + body
			}
			body = "[" + body + "]"
		default:
			body = `{}`
		}
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(client.Close)
	rig, path, cookie := creatorTestRig(t, client.URL, false)
	request, err := json.Marshal(map[string]any{
		"sourcePath": source, "format": "hybrid", "includePatterns": []string{"*.mkv"},
	})
	require.NoError(t, err)
	code, raw := rig.sendBody(t, http.MethodPost, path, "", cookie, string(request))
	require.Equal(t, http.StatusBadRequest, code, raw)
	require.Contains(t, raw, "file filters")
	require.Empty(t, add)

	taskID := creatorSubmit(t, rig, path, cookie, map[string]any{
		"sourcePath": source, "format": "hybrid", "optimizeAlignment": true, "paddedFileSizeLimit": 1024,
		"noDate": true, "includePatterns": []string{"*.mkv"}, "startSeeding": false,
	})
	form := <-add
	require.Equal(t, source, form.Get("sourcePath"))
	require.Equal(t, "hybrid", form.Get("format"))
	require.Equal(t, "true", form.Get("optimizeAlignment"))
	require.Equal(t, "1024", form.Get("paddedFileSizeLimit"))
	require.Equal(t, "false", form.Get("startSeeding"))
	status := creatorStatus(t, rig, path, cookie, taskID)
	require.Equal(t, "qbittorrent", status.Engine)
	require.Contains(t, status.ErrorMessage, "Cannot write output")
	require.NotContains(t, status.ErrorMessage, "test-credential")
	require.Equal(t, []qbittorrent.CreatorWarning{{Code: "skippedOptions", Options: []string{"includePatterns", "noDate"}}}, status.Warnings)

	request, err = json.Marshal(map[string]any{"sourcePath": source, "sourceHost": "qui", "format": "hybrid"})
	require.NoError(t, err)
	code, raw = rig.sendBody(t, http.MethodPost, path, "", cookie, string(request))
	require.Equal(t, http.StatusBadRequest, code, raw)
	require.Empty(t, add)

	creatorSubmit(t, rig, path, cookie, map[string]any{"sourcePath": source, "format": "v1"})
	require.Equal(t, source, (<-add).Get("sourcePath"))

	localID := creatorSubmit(t, rig, path, cookie, map[string]any{"sourcePath": source, "sourceHost": "qui", "startSeeding": false})
	creatorFinished(t, rig, path, cookie, localID)
	code, raw = rig.send(t, http.MethodGet, path+"/status", "", cookie)
	require.Equal(t, http.StatusOK, code, raw)
	var tasks []struct{ TaskID, TimeAdded string }
	require.NoError(t, json.Unmarshal([]byte(raw), &tasks))
	require.Len(t, tasks, 4)
	require.Equal(t, []string{localID, taskID, "outside-new", "outside-old"},
		[]string{tasks[0].TaskID, tasks[1].TaskID, tasks[2].TaskID, tasks[3].TaskID})
	submitted, err := time.Parse(time.RFC3339, tasks[1].TimeAdded)
	require.NoError(t, err, "qui knows when it sent this task")
	require.WithinDuration(t, time.Now(), submitted, time.Minute)
	require.Equal(t, "Tue Dec 1 08:00:00 2099", tasks[2].TimeAdded, "the zone of this time is unknown")

	statusFails.Store(true)
	code, raw = rig.send(t, http.MethodGet, path+"/status", "", cookie)
	require.Equal(t, http.StatusInternalServerError, code, raw)
	code, raw = rig.send(t, http.MethodGet, path+"/status?engine=qbittorrent", "", cookie)
	require.Equal(t, http.StatusInternalServerError, code, raw)
	code, raw = rig.send(t, http.MethodGet, path+"/status?engine=mkbrr", "", cookie)
	require.Equal(t, http.StatusOK, code, raw)
	require.Contains(t, raw, localID)
	require.NotContains(t, raw, `"remote"`)
}

func TestTorrentCreatorRequires32KiBWithoutTrackers(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("feature"), 0o600))
	rig, path, cookie := creatorTestRig(t, qbtstub.New(t, dir).URL, false)

	for _, field := range []string{"pieceSize", "maxPieceLength"} {
		code, body := rig.sendBody(t, http.MethodPost, path, "", cookie, `{"sourcePath":`+strconv.Quote(source)+`,"sourceHost":"qui","`+field+`":16384}`)
		require.Equal(t, http.StatusBadRequest, code, body)
		require.Contains(t, body, "32 KiB")
	}
	taskID := creatorSubmit(t, rig, path, cookie, map[string]any{
		"sourcePath": source, "sourceHost": "qui", "startSeeding": false, "pieceSize": 1 << 14,
		"trackers": []string{"https://portugas.org"},
	})
	result := creatorFinished(t, rig, path, cookie, taskID)
	require.Len(t, result.Artifacts, 1)
	require.Equal(t, 1<<14, result.Artifacts[0].PieceSize)
}

func TestTorrentCreatorFiltersFileWithComma(t *testing.T) {
	source := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(source, "feature.mkv"), []byte("feature"), 0o600))
	require.NoError(t, os.WriteFile(filepath.Join(source, "notes, private.txt"), []byte("notes"), 0o600))
	rig, path, cookie := creatorTestRig(t, qbtstub.New(t, source).URL, false)

	code, body := rig.sendBody(t, http.MethodPost, path, "", cookie, `{"sourcePath":`+strconv.Quote(source)+`,"sourceHost":"qui","excludePatterns":["notes, private.txt"]}`)
	require.Equal(t, http.StatusBadRequest, code, body)
	require.Contains(t, body, "use ? to match a comma")

	for _, pattern := range []string{"notes? private.txt", "*.{txt,nfo}"} {
		taskID := creatorSubmit(t, rig, path, cookie, map[string]any{
			"sourcePath": source, "sourceHost": "qui", "startSeeding": false, "excludePatterns": []string{pattern},
		})
		creatorFinished(t, rig, path, cookie, taskID)
		_, info, _ := creatorDownload(t, rig, path+"/"+taskID+"/file", cookie)
		require.Len(t, info.Files, 1)
		require.Equal(t, []string{"feature.mkv"}, info.Files[0].Path)
	}
}

func creatorTestRig(t *testing.T, clientURL string, localFilesystem bool) (*permissionRig, string, *http.Cookie) {
	t.Helper()
	rig := newPermissionRig(t)
	instance := creatorAddInstance(t, rig, "stub", clientURL, localFilesystem)
	return rig, fmt.Sprintf("/api/instances/%d/torrent-creator", instance.ID), rig.sessionCookie(t)
}

func creatorSubmit(t *testing.T, rig *permissionRig, path string, cookie *http.Cookie, request map[string]any) string {
	t.Helper()
	body, err := json.Marshal(request)
	require.NoError(t, err)
	code, raw := rig.sendBody(t, http.MethodPost, path, "", cookie, string(body))
	require.Equal(t, http.StatusCreated, code, raw)
	var result struct {
		TaskID string `json:"taskID"`
	}
	require.NoError(t, json.Unmarshal([]byte(raw), &result))
	require.NotEmpty(t, result.TaskID)
	return result.TaskID
}

type creatorTaskResponse struct {
	Engine       string
	Status       string
	Phase        string
	ErrorMessage string
	Warnings     []qbittorrent.CreatorWarning
	Artifacts    []qbittorrent.CreatorArtifact
}

func creatorStatus(t *testing.T, rig *permissionRig, path string, cookie *http.Cookie, id string) creatorTaskResponse {
	t.Helper()
	code, body := rig.send(t, http.MethodGet, path+"/status?taskID="+id, "", cookie)
	require.Equal(t, http.StatusOK, code, body)
	var tasks []creatorTaskResponse
	require.NoError(t, json.Unmarshal([]byte(body), &tasks))
	require.Len(t, tasks, 1)
	return tasks[0]
}

func creatorFinished(t *testing.T, rig *permissionRig, path string, cookie *http.Cookie, id string) creatorTaskResponse {
	t.Helper()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	timeout := time.NewTimer(10 * time.Second)
	defer timeout.Stop()
	for {
		task := creatorStatus(t, rig, path, cookie, id)
		switch task.Status {
		case "Finished":
			return task
		case "Failed":
			t.Fatal(task.ErrorMessage)
		}
		select {
		case <-ticker.C:
		case <-timeout.C:
			t.Fatalf("task %s is still %s", id, task.Status)
		}
	}
}

func creatorDownload(t *testing.T, rig *permissionRig, path string, cookie *http.Cookie) (*metainfo.MetaInfo, metainfo.Info, string) {
	t.Helper()
	code, raw := rig.send(t, http.MethodGet, path, "", cookie)
	require.Equal(t, http.StatusOK, code)
	mi, err := metainfo.Load(strings.NewReader(raw))
	require.NoError(t, err)
	info, err := mi.UnmarshalInfo()
	require.NoError(t, err)
	return mi, info, raw
}

func creatorAddInstance(t *testing.T, rig *permissionRig, name, clientURL string, localFilesystem bool) *models.Instance {
	t.Helper()
	inst, err := rig.deps.InstanceStore.Create(t.Context(), name, clientURL, "user", "pass", nil, nil, false, &localFilesystem)
	require.NoError(t, err)
	return inst
}

func creatorBuildTorrent(t *testing.T, info metainfo.Info) []byte {
	t.Helper()
	infoBytes, err := bencode.Marshal(&info)
	require.NoError(t, err)
	var buf bytes.Buffer
	require.NoError(t, (&metainfo.MetaInfo{InfoBytes: infoBytes}).Write(&buf))
	return buf.Bytes()
}
