package qbtstub

import (
	"bytes"
	"encoding/json/v2"
	"mime/multipart"
	"net/http"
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
	for name, category := range map[string]string{"with a category": "tv/4k", "without a category": ""} {
		t.Run(name, func(t *testing.T) {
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
			require.NoError(t, form.WriteField("category", category))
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
			want := map[string]qbt.Category{}
			if category != "" {
				want[category] = qbt.Category{Name: category}
			}
			require.Equal(t, want, categories)
		})
	}
}
