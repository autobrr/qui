package qbtstub

import (
	"bytes"
	"encoding/json/v2"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"
)

func TestEditCategoryFollowsTheVersion(t *testing.T) {
	edit := func(t *testing.T, s *Server, form url.Values) int {
		t.Helper()
		resp, err := http.Post(s.URL+"/api/v2/torrents/editCategory", "application/x-www-form-urlencoded", strings.NewReader(form.Encode()))
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())
		return resp.StatusCode
	}
	inc := &qbt.CategoryDownloadPath{Enabled: true, Path: "/inc"}
	saveOnly := url.Values{"category": {"c"}, "savePath": {"/new"}}

	t.Run("5.1 replaces every option", func(t *testing.T) {
		s := New(t, "/data")
		s.AddCategory("c", "/old")
		s.SetCategoryDownloadPath("c", inc)
		require.Equal(t, http.StatusOK, edit(t, s, saveOnly))
		require.Nil(t, s.CategoryDownloadPath("c"))
	})
	t.Run("5.1 refuses an edit that changes nothing", func(t *testing.T) {
		s := New(t, "/data")
		s.AddCategory("c", "/old")
		require.Equal(t, http.StatusConflict, edit(t, s, url.Values{"category": {"c"}, "savePath": {"/old/"}}))
		require.Equal(t, 1, s.Conflicts("torrents/editCategory"))
	})
	t.Run("5.2 replaces every option", func(t *testing.T) {
		s := New(t, "/data")
		s.WebAPIVersion = "2.15.1"
		s.AddCategory("c", "/old")
		s.SetCategoryDownloadPath("c", &qbt.CategoryDownloadPath{})
		require.Equal(t, http.StatusOK, edit(t, s, saveOnly))
		require.Nil(t, s.CategoryDownloadPath("c"))
	})
	for _, version := range []string{"2.11.4", "2.15.1"} {
		t.Run(version+" refuses an edit without a save path", func(t *testing.T) {
			s := New(t, "/data")
			s.WebAPIVersion = version
			s.AddCategory("c", "/old")
			s.SetCategoryDownloadPath("c", inc)
			require.Equal(t, http.StatusBadRequest, edit(t, s, url.Values{"category": {"c"}, "downloadPathEnabled": {"false"}}))
			require.Equal(t, http.StatusBadRequest, edit(t, s, url.Values{"category": {"missing"}}))
			require.Equal(t, "/old", s.categoryPath("c"))
			require.Equal(t, inc, s.CategoryDownloadPath("c"))
			require.Zero(t, s.Conflicts("torrents/editCategory"))
		})
		t.Run(version+" takes an empty save path as the default path plus the category name", func(t *testing.T) {
			s := New(t, "/data")
			s.WebAPIVersion = version
			s.AddCategory("c", "/old")
			require.Equal(t, http.StatusOK, edit(t, s, url.Values{"category": {"c"}, "savePath": {""}}))
			require.Equal(t, filepath.Join("/data", "c"), s.categoryPath("c"))
		})
	}
	t.Run("5.3 keeps what the edit leaves out", func(t *testing.T) {
		s := New(t, "/data")
		s.WebAPIVersion = "2.16.1"
		s.AddCategory("c", "/old")
		s.SetCategoryDownloadPath("c", inc)
		require.Equal(t, http.StatusOK, edit(t, s, saveOnly))
		require.Equal(t, inc, s.CategoryDownloadPath("c"))
		require.Equal(t, http.StatusOK, edit(t, s, url.Values{"category": {"c"}, "downloadPathEnabled": {""}}))
		require.Nil(t, s.CategoryDownloadPath("c"))
	})
}

func post(t *testing.T, s *Server, endpoint string, form url.Values) {
	t.Helper()
	resp, err := http.Post(s.URL+"/api/v2/"+endpoint, "application/x-www-form-urlencoded", strings.NewReader(form.Encode()))
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, http.StatusOK, resp.StatusCode)
}

func TestRemoveCategoriesTakesSubcategoriesOnlyWhenTheyAreOn(t *testing.T) {
	for name, tc := range map[string]struct {
		webAPI string
		off    bool
		kept   bool
	}{
		"subcategories on":  {},
		"subcategories off": {off: true, kept: true},
		"Web API 2.15.0, which has no subcategory setting": {webAPI: "2.15.0", off: true},
	} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			s := New(t, root)
			s.WebAPIVersion, s.SubcategoriesOff = tc.webAPI, tc.off
			s.AddCategory("tv", "")
			s.AddCategory("tv/hd", "")
			s.SetCategoryDownloadPath("tv/hd", &qbt.CategoryDownloadPath{Enabled: true, Path: filepath.Join(root, "inc")})
			hash := strings.Repeat("a", 40)
			s.Add(Torrent{Hash: hash, Name: "Show", Category: "tv/hd", SavePath: filepath.Join(root, "tv", "hd")})

			post(t, s, "torrents/removeCategories", url.Values{"categories": {"tv"}})

			s.mu.Lock()
			_, kept := s.categories["tv/hd"]
			category := s.torrents[hash].Category
			s.mu.Unlock()
			want := ""
			if tc.kept {
				want = "tv/hd"
			}
			require.Equal(t, want, category)
			require.Equal(t, tc.kept, kept)
			require.Equal(t, tc.kept, s.CategoryDownloadPath("tv/hd") != nil)

			resp, err := http.Get(s.URL + "/api/v2/app/preferences")
			require.NoError(t, err)
			defer resp.Body.Close()
			var prefs struct {
				UseSubcategories *bool `json:"use_subcategories"`
			}
			require.NoError(t, json.UnmarshalRead(resp.Body, &prefs))
			require.Equal(t, tc.webAPI == "", prefs.UseSubcategories != nil)
		})
	}
}

func TestSetCategoryToTheCurrentCategoryChangesNothing(t *testing.T) {
	root := t.TempDir()
	s := New(t, root)
	s.TorrentChangedTMMOff = true
	s.AddCategory("tv", "")
	hash := strings.Repeat("a", 40)
	s.Add(Torrent{Hash: hash, Name: "Show", Category: "tv", SavePath: filepath.Join(root, "elsewhere"), AutoTMM: true})

	post(t, s, "torrents/setCategory", url.Values{"hashes": {hash}, "category": {"tv"}})

	s.mu.Lock()
	defer s.mu.Unlock()
	require.Equal(t, 1, s.writes["torrents/setCategory"])
	require.True(t, s.torrents[hash].AutoTMM)
	require.Equal(t, filepath.Join(root, "elsewhere"), s.torrents[hash].SavePath)
}

func TestHashCheckFindsDamagedPieces(t *testing.T) {
	dir := t.TempDir()
	s := New(t, dir)
	s.HashCheck, s.IncompleteFilesExt = true, true
	a, b := bytes.Repeat([]byte("a"), 32), bytes.Repeat([]byte("b"), 32)
	data, hash := NewContentTorrent(t, "Show.S01.1080p-GRP", 16, ContentFile{"a.bin", a}, ContentFile{"b.bin", b})
	folder := filepath.Join(dir, "Show.S01.1080p-GRP")
	require.NoError(t, os.MkdirAll(folder, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(folder, "a.bin"), a, 0o600))
	damaged := bytes.Clone(b)
	damaged[20] ^= 0xff
	require.NoError(t, os.WriteFile(filepath.Join(folder, "b.bin"), damaged, 0o600))

	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("torrents", "x.torrent")
	require.NoError(t, err)
	_, err = part.Write(data)
	require.NoError(t, err)
	require.NoError(t, form.WriteField("savepath", dir))
	require.NoError(t, form.WriteField("stopCondition", "FilesChecked"))
	require.NoError(t, form.Close())
	resp, err := http.Post(s.URL+"/api/v2/torrents/add", form.FormDataContentType(), &body)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, http.StatusOK, resp.StatusCode)

	resp, err = http.Get(s.URL + "/api/v2/sync/maindata?rid=0")
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	resp, err = http.Get(s.URL + "/api/v2/torrents/pieceStates?hash=" + hash)
	require.NoError(t, err)
	var states []int
	require.NoError(t, json.UnmarshalRead(resp.Body, &states))
	require.NoError(t, resp.Body.Close())

	require.Equal(t, []int{2, 2, 2, 0}, states)
	require.True(t, s.Stopped(hash))
	require.FileExists(t, filepath.Join(folder, "a.bin"))
	require.FileExists(t, filepath.Join(folder, "b.bin.!qB"))
	require.NoFileExists(t, filepath.Join(folder, "b.bin"))
}

func TestAddCreatesTheCategoryOfTheTorrentWhenItIsMissing(t *testing.T) {
	dir := t.TempDir()
	s := New(t, dir)
	data, _ := NewContentTorrent(t, "Show.S01.1080p-GRP", 16, ContentFile{"a.bin", bytes.Repeat([]byte("a"), 32)})
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	part, err := form.CreateFormFile("torrents", "x.torrent")
	require.NoError(t, err)
	_, err = part.Write(data)
	require.NoError(t, err)
	require.NoError(t, form.WriteField("savepath", dir))
	require.NoError(t, form.WriteField("category", "tv/4k"))
	require.NoError(t, form.Close())

	resp, err := http.Post(s.URL+"/api/v2/torrents/add", form.FormDataContentType(), &body)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, http.StatusOK, resp.StatusCode)

	resp, err = http.Get(s.URL + "/api/v2/torrents/categories")
	require.NoError(t, err)
	defer resp.Body.Close()
	var categories map[string]qbt.Category
	require.NoError(t, json.UnmarshalRead(resp.Body, &categories))
	require.Equal(t, map[string]qbt.Category{"tv/4k": {Name: "tv/4k"}}, categories)
}

func TestPreferencesDownloadPath(t *testing.T) {
	root := t.TempDir()
	s := New(t, root)
	for _, tc := range []struct{ configured, want string }{
		{"", filepath.Join(root, "incomplete")},
		{filepath.Join(root, "custom"), filepath.Join(root, "custom")},
	} {
		s.DownloadPath = tc.configured
		w := httptest.NewRecorder()
		s.serve(w, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v2/app/preferences", nil))
		var prefs struct {
			TempPath string `json:"temp_path"`
		}
		require.NoError(t, json.UnmarshalRead(w.Body, &prefs))
		require.Equal(t, tc.want, prefs.TempPath)
	}
}

func TestMainDataAfterFailedSync(t *testing.T) {
	s := New(t, t.TempDir())
	s.FailSyncs = 1
	s.PartialUpdates = true
	syncData := func(rid string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		s.serve(w, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v2/sync/maindata?rid="+rid, nil))
		return w
	}
	require.Equal(t, http.StatusInternalServerError, syncData("0").Code)
	for _, tc := range []struct {
		rid  string
		next int
		full bool
	}{
		{"0", 1, true},
		{"1", 2, false},
	} {
		w := syncData(tc.rid)
		require.Equal(t, http.StatusOK, w.Code)
		var data struct {
			RID  int  `json:"rid"`
			Full bool `json:"full_update"`
		}
		require.NoError(t, json.UnmarshalRead(w.Body, &data))
		require.Equal(t, tc.next, data.RID)
		require.Equal(t, tc.full, data.Full)
	}
}

func TestMainDataDelayedDownloadTotal(t *testing.T) {
	root := t.TempDir()
	s := New(t, root)
	hash := strings.Repeat("a", 40)
	s.Add(Torrent{Hash: hash, Name: "Show", SavePath: root, add: &added{
		checked: true, progress: 1, sizes: []int64{32}, downloaded: 32, allTimeLate: 1,
	}})
	for _, want := range []int64{0, 32} {
		w := httptest.NewRecorder()
		s.serve(w, httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/v2/sync/maindata?rid=0", nil))
		var data struct {
			Torrents map[string]struct {
				State      string `json:"state"`
				Downloaded int64  `json:"downloaded"`
				Session    int64  `json:"downloaded_session"`
			} `json:"torrents"`
		}
		require.NoError(t, json.UnmarshalRead(w.Body, &data))
		row := data.Torrents[hash]
		require.Equal(t, "stalledUP", row.State)
		require.Equal(t, int64(32), row.Session)
		require.Equal(t, want, row.Downloaded)
	}
}

func TestSetCategoryConflicts(t *testing.T) {
	root := t.TempDir()
	s := New(t, root)
	s.AddCategory("tv", "")
	first, second := strings.Repeat("a", 40), strings.Repeat("b", 40)
	s.Add(Torrent{Hash: first, Name: "First", SavePath: root})
	s.Add(Torrent{Hash: second, Name: "Second", SavePath: root})
	s.ConflictAfter = 1
	for _, category := range []string{"missing", "tv"} {
		form := url.Values{"hashes": {first + "|" + second}, "category": {category}}
		r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/v2/torrents/setCategory", strings.NewReader(form.Encode()))
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		w := httptest.NewRecorder()
		s.serve(w, r)
		require.Equal(t, http.StatusConflict, w.Code)
		require.Equal(t, form, s.LastParams("torrents/setCategory"))
		require.Empty(t, s.torrents[second].Category)
		if category == "missing" {
			require.Empty(t, s.torrents[first].Category)
		} else {
			require.Equal(t, category, s.torrents[first].Category)
		}
	}
}
