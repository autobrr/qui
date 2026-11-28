// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"bytes"
	"cmp"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

func save(channelDir string, b build, replies []reply, start time.Time) (string, error) {
	files := make(map[string][]byte, len(replies))
	for _, r := range replies {
		data, err := normalize(r.file, r.body, start)
		if err != nil {
			return "", err
		}
		files[r.file] = data
	}
	versions, err := savedVersions(channelDir)
	if err != nil {
		return "", err
	}
	if newer := newerSaved(b, versions); newer != "" {
		return "", fmt.Errorf("%s keeps only its newest build, and %s is newer than %s", b.channel.name, newer, b.version)
	}
	previous := ""
	for _, v := range slices.Backward(versions) {
		if v != b.version && (!b.channel.keepsAll || compareVersions(v, b.version) < 0) {
			previous = v
			break
		}
	}
	changed, err := changedFiles(filepath.Join(channelDir, previous), previous != "", files)
	if err != nil {
		return "", err
	}

	if err := replaceFolder(channelDir, b.version, files); err != nil {
		return "", err
	}
	if !b.channel.keepsAll {
		for _, v := range versions {
			if v != b.version {
				if err := os.RemoveAll(filepath.Join(channelDir, v)); err != nil {
					return "", err
				}
			}
		}
	}

	action := "first capture"
	switch {
	case previous != "" && b.channel.keepsAll:
		action = "new, compared with " + previous
	case previous != "":
		action = "replaces " + previous
	}
	list := "none"
	if len(changed) > 0 {
		list = "`" + strings.Join(changed, "`, `") + "`"
	}
	return fmt.Sprintf("| %s | %s | %s | %s |", b.channel.name, b.version, action, list), nil
}

func replaceFolder(channelDir, version string, files map[string][]byte) error {
	tmp := filepath.Join(channelDir, "."+version+".tmp")
	if err := os.RemoveAll(tmp); err != nil {
		return err
	}
	err := writeFiles(tmp, files)
	if err == nil {
		final := filepath.Join(channelDir, version)
		if err = os.RemoveAll(final); err == nil {
			err = os.Rename(tmp, final)
		}
	}
	if err != nil {
		_ = os.RemoveAll(tmp)
	}
	return err
}

func writeFiles(dir string, files map[string][]byte) error {
	for name, data := range files {
		target := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(target), 0o750); err != nil {
			return err
		}
		if err := os.WriteFile(target, data, 0o600); err != nil {
			return err
		}
	}
	return nil
}

func newerSaved(b build, versions []string) string {
	if b.channel.keepsAll || len(versions) == 0 || compareVersions(versions[len(versions)-1], b.version) <= 0 {
		return ""
	}
	return versions[len(versions)-1]
}

func savedVersions(channelDir string) ([]string, error) {
	entries, err := os.ReadDir(channelDir)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var versions []string
	for _, e := range entries {
		if e.IsDir() && versionPattern.MatchString(e.Name()) {
			versions = append(versions, e.Name())
		}
	}
	slices.SortFunc(versions, compareVersions)
	return versions, nil
}

func compareVersions(a, b string) int {
	as, bs := strings.Split(a, "."), strings.Split(b, ".")
	for i := range min(len(as), len(bs)) {
		x, _ := strconv.Atoi(as[i])
		y, _ := strconv.Atoi(bs[i])
		if c := cmp.Compare(x, y); c != 0 {
			return c
		}
	}
	return cmp.Compare(len(as), len(bs))
}

func changedFiles(previousDir string, hasPrevious bool, files map[string][]byte) ([]string, error) {
	if !hasPrevious {
		return slices.Sorted(maps.Keys(files)), nil
	}
	old := map[string][]byte{}
	err := filepath.WalkDir(previousDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(previousDir, path)
		old[filepath.ToSlash(rel)] = data
		return err
	})
	if err != nil {
		return nil, err
	}
	var changed []string
	for name, data := range files {
		if prev, ok := old[name]; !ok || !bytes.Equal(prev, data) {
			changed = append(changed, name)
		}
	}
	for name := range old {
		if _, ok := files[name]; !ok {
			changed = append(changed, name+" (removed)")
		}
	}
	slices.Sort(changed)
	return changed, nil
}
