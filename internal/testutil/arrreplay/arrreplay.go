// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package arrreplay

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"testing"
)

var version = regexp.MustCompile(`^\d+(?:\.\d+)+$`)

type Capture struct {
	Name string
	Dir  string
}

func Saved(t testing.TB, app string) []Capture {
	t.Helper()
	dirs, err := filepath.Glob(filepath.Join("testdata", "captures", app, "*", "*"))
	if err != nil {
		t.Fatal(err)
	}
	var captures []Capture
	for _, dir := range dirs {
		if info, err := os.Stat(dir); err != nil || !info.IsDir() || !version.MatchString(filepath.Base(dir)) {
			continue
		}
		channel, version := filepath.Base(filepath.Dir(dir)), filepath.Base(dir)
		captures = append(captures, Capture{Name: app + "/" + channel + "/" + version, Dir: dir})
	}
	if len(captures) == 0 {
		t.Fatalf("no saved %s replies in testdata/captures/%s: run `go run . %s` in scripts/arrcapture", app, app, app)
	}
	return captures
}

func Serve(t testing.TB, c Capture, file func(r *http.Request) string) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := file(r)
		data, err := os.ReadFile(filepath.Join(c.Dir, filepath.FromSlash(name)))
		if err != nil {
			t.Errorf("%s has no saved reply for %s %s: %v", c.Name, r.Method, r.URL, err)
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write(data)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func Check[T comparable](t testing.TB, field string, got, want T) {
	t.Helper()
	if got != want {
		t.Errorf("%s = %v, want %v", field, got, want)
	}
}
