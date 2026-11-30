// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package handlers

import (
	"cmp"
	"fmt"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/autobrr/qui/internal/domain"
)

func FuzzPostgresTargetShowsNoDSNCredentials(f *testing.F) {
	for _, kv := range os.Environ() {
		if name, _, _ := strings.Cut(kv, "="); strings.HasPrefix(name, "PG") {
			f.Setenv(name, "")
		}
	}
	f.Setenv("HOME", f.TempDir())
	f.Setenv("APPDATA", f.TempDir())

	f.Add(true, "db.example.invalid", uint16(6432), "qui_prod", "qui", "hunter2")
	f.Add(true, "db.example.invalid", uint16(5432), "qui", "qui", "p@ss word")
	f.Add(true, "10.0.0.5", uint16(0), "qui", "", "it's\\secret")
	f.Add(false, "db.example.invalid", uint16(0), "qui_prod", "qui", "hunter2")
	f.Add(false, "db.example.invalid", uint16(5433), "qui", "admin", "p:a/s?s#w@rd")
	f.Add(false, "localhost", uint16(1), "q", "Q", "%41")
	f.Fuzz(func(t *testing.T, keyValue bool, host string, port uint16, dbname, user, password string) {
		host = cmp.Or(keepOnly(host, "abcdefghijklmnopqrstuvwxyz0123456789.-"), "db.example.invalid")
		dbname = cmp.Or(keepOnly(dbname, "abcdefghijklmnopqrstuvwxyz0123456789_"), "qui")
		port = cmp.Or(port, 5432)
		user = strings.ReplaceAll(strings.ToValidUTF8(user, ""), "\x00", "")
		password = strings.ReplaceAll(strings.ToValidUTF8(password, ""), "\x00", "")

		var dsn string
		if keyValue {
			quote := strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace
			dsn = fmt.Sprintf("host='%s' port=%d dbname='%s' user='%s' password='%s' sslmode=disable",
				quote(host), port, quote(dbname), quote(user), quote(password))
		} else {
			dsn = (&url.URL{
				Scheme:   "postgres",
				User:     url.UserPassword(user, password),
				Host:     net.JoinHostPort(host, strconv.Itoa(int(port))),
				Path:     "/" + dbname,
				RawQuery: "sslmode=disable",
			}).String()
		}

		got := postgresTarget(&domain.Config{DatabaseDSN: dsn})
		want := net.JoinHostPort(host, strconv.Itoa(int(port))) + "/" + dbname
		for _, secret := range []string{password, user} {
			if secret != "" && !strings.Contains(want, secret) && strings.Contains(got, secret) {
				t.Fatalf("postgresTarget(%q) = %q shows the credential %q", dsn, got, secret)
			}
		}
		if got != want {
			t.Fatalf("postgresTarget(%q) = %q, want %q", dsn, got, want)
		}
	})
}

func keepOnly(s, allowed string) string {
	return strings.Map(func(r rune) rune {
		if strings.ContainsRune(allowed, r) {
			return r
		}
		return -1
	}, s)
}
