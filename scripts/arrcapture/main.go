// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"fmt"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const usage = `usage: go run . sonarr|radarr|prowlarr [version...]

Runs each build of the app in a local Docker container, makes the calls that qui
makes, and saves the replies as test data. A version is <version> for a stable
build, develop-<version> for a Sonarr develop build, and nightly-<version> for a
Radarr or Prowlarr nightly build. With no version, it captures the newest build
of each channel that has no saved folder yet. It prints one Markdown table row
for each saved build.`

func main() {
	if len(os.Args) == 2 && os.Args[1] == "torznab" {
		log.Fatal(serveTorznab())
	}
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	app, ok := findApp(os.Args[1])
	if !ok {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	interrupt := make(chan os.Signal, 1)
	signal.Notify(interrupt, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-interrupt
		runCleanups()
		os.Exit(130)
	}()
	err := run(app, os.Args[2:])
	runCleanups()
	if err != nil {
		log.Fatal(err)
	}
}

func run(app appSpec, args []string) error {
	out, err := exec.Command("git", "rev-parse", "--show-toplevel").Output()
	if err != nil {
		return fmt.Errorf("find the qui checkout: %w", err)
	}
	root := strings.TrimSpace(string(out))
	var builds []build
	for _, arg := range args {
		b, err := parseBuild(app, arg)
		if err != nil {
			return err
		}
		builds = append(builds, b)
	}
	if len(args) == 0 {
		if builds, err = newBuilds(app, root); err != nil {
			return err
		}
	}
	cache, err := os.UserCacheDir()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(cache, 0o700); err != nil {
		return err
	}
	for _, b := range builds {
		scratch, err := os.MkdirTemp(cache, "qui-arrcapture-")
		if err != nil {
			return err
		}
		onCleanup(func() { _ = os.RemoveAll(scratch) })
		start := time.Now().UTC()
		fmt.Fprintf(os.Stderr, "capturing %s\n", b.image(app))
		replies, err := captureBuild(app, b, scratch, filepath.Join(root, "scripts", "arrcapture"))
		if err != nil {
			return fmt.Errorf("%s: %w", b.image(app), err)
		}
		row, err := save(filepath.Join(root, app.dataDir, b.channel.name), b, replies, start)
		if err != nil {
			return err
		}
		fmt.Printf("| %s %s\n", app.name, row)
		runCleanups()
	}
	return nil
}

func captureBuild(app appSpec, b build, scratch, moduleDir string) ([]reply, error) {
	network := ""
	if app.internal {
		var err error
		if network, err = createInternalNetwork(); err != nil {
			return nil, err
		}
		if err := startTorznab(b.image(app), network, scratch, moduleDir); err != nil {
			return nil, err
		}
	}
	c, err := startApp(app, b.image(app), network, scratch)
	if err != nil {
		return nil, err
	}
	return app.capture(c)
}
