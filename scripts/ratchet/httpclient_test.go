// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCountHTTPClients(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name string
		src  string
		want int
	}{
		{"a literal behind a pointer", `import "net/http"; var c = &http.Client{Timeout: 1}`, 1},
		{"a renamed import", `import web "net/http"; var c = web.Client{}`, 1},
		{"new and a zero value", `import "net/http"; var a = new(http.Client); var b http.Client`, 2},
		{"the default client", `import "net/http"; func f() { http.DefaultClient.Do(nil); http.Get("") }`, 2},
		{"a client that the caller passes in", `import "net/http"; type T struct{ c *http.Client }; func f(c *http.Client) { c.Get("") }`, 0},
		{"the constructor", `import ("net/http"; "github.com/autobrr/qui/pkg/httphelpers"); var c *http.Client = httphelpers.NewClient(0, nil)`, 0},
		{"a declared type with a literal", `import "net/http"; var c http.Client = http.Client{}`, 1},
		{"a declared type with the constructor", `import ("net/http"; "github.com/autobrr/qui/pkg/httphelpers"); var c http.Client = *httphelpers.NewClient(0, nil)`, 0},
		{"another package with a Client", `import http "example.invalid/other"; var c = http.Client{}`, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			n, err := countHTTPClients("x.go", []byte("package x\n"+tt.src+"\n"))
			require.NoError(t, err)
			require.Equal(t, tt.want, n)
		})
	}
}
