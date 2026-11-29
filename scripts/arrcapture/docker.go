// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"bytes"
	"encoding/json/v2"
	"fmt"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const pollInterval = 2 * time.Second

const configXML = `<Config>
  <ApiKey>` + apiKey + `</ApiKey>
  <AnalyticsEnabled>False</AnalyticsEnabled>
  <UpdateAutomatically>False</UpdateAutomatically>
  <UpdateMechanism>Docker</UpdateMechanism>
  <AuthenticationMethod>External</AuthenticationMethod>
  <LogLevel>info</LogLevel>
</Config>
`

type container struct {
	name string
	host string
}

func (c *container) do(method, path string, query url.Values, body []byte) (int, []byte, error) {
	target := url.URL{Scheme: "http", Host: c.host, Path: path, RawQuery: query.Encode()}
	args := []string{"exec", "-i", c.name, "curl", "-sS", "--max-time", "120", "-X", method,
		"-H", "X-Api-Key: " + apiKey, "-H", "Content-Type: application/json", "-w", "\n%{http_code}"}
	if body != nil {
		args = append(args, "--data-binary", "@-")
	}
	cmd := exec.Command("docker", append(args, target.String())...)
	cmd.Stdin = bytes.NewReader(body)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return 0, nil, fmt.Errorf("%s %s: %w: %s", method, path, err, strings.TrimSpace(stderr.String()))
	}
	reply, code, ok := bytes.CutLast(out, []byte("\n"))
	if !ok {
		return 0, nil, fmt.Errorf("%s %s: curl printed no status", method, path)
	}
	status, err := strconv.Atoi(string(code))
	if err != nil {
		return 0, nil, fmt.Errorf("%s %s: %w", method, path, err)
	}
	return status, reply, nil
}

func startApp(spec appSpec, image, network, scratch string) (*container, error) {
	name := fmt.Sprintf("qui-capture-%s-%d", spec.name, os.Getpid())
	args := []string{"create", "--name", name, "-e", "PUID=1000", "-e", "PGID=1000", "-e", "TZ=Etc/UTC"}
	if network != "" {
		args = append(args, "--network", network)
	}
	if _, err := docker(append(args, image)...); err != nil {
		return nil, err
	}
	onCleanup(func() { _, _ = docker("rm", "-f", "-v", name) })
	config := filepath.Join(scratch, "config.xml")
	if err := os.WriteFile(config, []byte(configXML), 0o600); err != nil {
		return nil, err
	}
	if _, err := docker("cp", config, name+":/config/config.xml"); err != nil {
		return nil, err
	}
	if _, err := docker("start", name); err != nil {
		return nil, err
	}
	c := &container{name: name, host: fmt.Sprintf("localhost:%d", spec.port)}
	err := poll(5*time.Minute, func() (bool, error) {
		_, err := get(c, "/api/"+spec.apiVersion+"/system/status", nil)
		return err == nil, nil
	})
	if err != nil {
		return nil, fmt.Errorf("%s did not start: %w", image, err)
	}
	if spec.rootFolder != "" {
		if _, err := docker("exec", name, "sh", "-c", "mkdir -p "+spec.rootFolder+" && chown abc:abc "+spec.rootFolder); err != nil {
			return nil, err
		}
	}
	return c, nil
}

func startTorznab(image, network, scratch, moduleDir string) error {
	binary := filepath.Join(scratch, "torznab")
	build := exec.Command("go", "build", "-o", binary, ".")
	build.Dir = moduleDir
	build.Env = append(os.Environ(), "CGO_ENABLED=0", "GOOS=linux")
	if out, err := build.CombinedOutput(); err != nil {
		return fmt.Errorf("build the fake Torznab indexer: %w: %s", err, out)
	}
	name := fmt.Sprintf("qui-capture-torznab-%d", os.Getpid())
	if _, err := docker("create", "--name", name, "--network", network, "--network-alias", torznabAlias,
		"--entrypoint", "/torznab", image, "torznab"); err != nil {
		return err
	}
	onCleanup(func() { _, _ = docker("rm", "-f", "-v", name) })
	if _, err := docker("cp", binary, name+":/torznab"); err != nil {
		return err
	}
	_, err := docker("start", name)
	return err
}

func createInternalNetwork() (string, error) {
	name := fmt.Sprintf("qui-capture-%d", os.Getpid())
	if _, err := docker("network", "create", "--internal", name); err != nil {
		return "", err
	}
	onCleanup(func() { _, _ = docker("network", "rm", name) })
	return name, nil
}

func newestVersion(image string) (string, error) {
	out, err := docker("buildx", "imagetools", "inspect", image, "--format", "{{json .Image}}")
	if err != nil {
		return "", err
	}
	var platforms map[string]struct {
		Config struct {
			Labels map[string]string `json:"Labels"`
		} `json:"config"`
	}
	if err := json.Unmarshal(out, &platforms); err != nil {
		return "", fmt.Errorf("%s: %w", image, err)
	}
	for _, platform := range slices.Sorted(maps.Keys(platforms)) {
		if label := platforms[platform].Config.Labels["org.opencontainers.image.version"]; label != "" {
			version, _, _ := strings.Cut(label, "-ls")
			if !versionPattern.MatchString(version) {
				return "", fmt.Errorf("%s: unexpected version label %q", image, label)
			}
			return version, nil
		}
	}
	return "", fmt.Errorf("%s: no version label", image)
}

func docker(args ...string) ([]byte, error) {
	cmd := exec.Command("docker", args...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("docker %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
	}
	return out, nil
}

var cleanups struct {
	sync.Mutex
	fns []func()
}

func onCleanup(fn func()) {
	cleanups.Lock()
	defer cleanups.Unlock()
	cleanups.fns = append(cleanups.fns, fn)
}

func runCleanups() {
	cleanups.Lock()
	defer cleanups.Unlock()
	for _, fn := range slices.Backward(cleanups.fns) {
		fn()
	}
	cleanups.fns = nil
}
