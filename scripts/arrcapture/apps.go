// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

var versionPattern = regexp.MustCompile(`^\d+(?:\.\d+)+$`)

type channel struct {
	name        string
	floatingTag string
	tagPrefix   string
	keepsAll    bool
}

var (
	stable  = channel{name: "stable", floatingTag: "latest", tagPrefix: "version-", keepsAll: true}
	develop = channel{name: "develop", floatingTag: "develop", tagPrefix: "develop-version-"}
	nightly = channel{name: "nightly", floatingTag: "nightly", tagPrefix: "nightly-version-"}
)

type appSpec struct {
	name       string
	port       int
	apiVersion string
	rootFolder string
	channels   []channel
	dataDir    string
	internal   bool
	capture    func(a api) ([]reply, error)
}

func (s appSpec) repository() string {
	return "lscr.io/linuxserver/" + s.name
}

var apps = []appSpec{
	{
		name: "sonarr", port: 8989, apiVersion: "v3", rootFolder: sonarrLibrary.rootFolder,
		channels: []channel{stable, develop},
		dataDir:  filepath.Join("internal", "services", "arr", "testdata", "captures", "sonarr"),
		capture:  func(a api) ([]reply, error) { return captureArr(a, sonarrLibrary) },
	},
	{
		name: "radarr", port: 7878, apiVersion: "v3", rootFolder: radarrLibrary.rootFolder,
		channels: []channel{stable, nightly},
		dataDir:  filepath.Join("internal", "services", "arr", "testdata", "captures", "radarr"),
		capture:  func(a api) ([]reply, error) { return captureArr(a, radarrLibrary) },
	},
	{
		name: "prowlarr", port: 9696, apiVersion: "v1",
		channels: []channel{stable, nightly},
		dataDir:  filepath.Join("internal", "services", "jackett", "testdata", "captures", "prowlarr"),
		internal: true,
		capture: func(a api) ([]reply, error) {
			return captureProwlarr(a, fmt.Sprintf("http://%s:%d", torznabAlias, torznabPort))
		},
	},
}

func findApp(name string) (appSpec, bool) {
	for _, app := range apps {
		if app.name == name {
			return app, true
		}
	}
	return appSpec{}, false
}

type build struct {
	channel channel
	version string
}

func (b build) image(app appSpec) string {
	return app.repository() + ":" + b.channel.tagPrefix + b.version
}

func parseBuild(app appSpec, arg string) (build, error) {
	if versionPattern.MatchString(arg) {
		return build{channel: stable, version: arg}, nil
	}
	names := []string{"<version>"}
	for _, ch := range app.channels[1:] {
		if version, ok := strings.CutPrefix(arg, ch.name+"-"); ok && versionPattern.MatchString(version) {
			return build{channel: ch, version: version}, nil
		}
		names = append(names, ch.name+"-<version>")
	}
	return build{}, fmt.Errorf("%s: %q is not %s", app.name, arg, strings.Join(names, " or "))
}

func newBuilds(app appSpec, root string) ([]build, error) {
	var builds []build
	for _, ch := range app.channels {
		version, err := newestVersion(app.repository() + ":" + ch.floatingTag)
		if err != nil {
			return nil, err
		}
		b := build{channel: ch, version: version}
		versions, err := savedVersions(filepath.Join(root, app.dataDir, ch.name))
		if err != nil {
			return nil, err
		}
		if slices.Contains(versions, version) {
			fmt.Fprintf(os.Stderr, "%s %s %s is saved already\n", app.name, ch.name, version)
			continue
		}
		if newer := newerSaved(b, versions); newer != "" {
			fmt.Fprintf(os.Stderr, "%s %s %s is older than the saved %s\n", app.name, ch.name, version, newer)
			continue
		}
		builds = append(builds, b)
	}
	return builds, nil
}
