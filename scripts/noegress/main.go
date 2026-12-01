// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build linux

package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

const insideStage = "--noegress-inside"

func main() {
	if len(os.Args) > 3 && os.Args[1] == insideStage {
		os.Exit(inside(os.Args[2], os.Args[3:]))
	}
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: noegress <command> [args...]")
		os.Exit(2)
	}
	os.Exit(isolated(os.Args[1:]))
}

func isolated(command []string) int {
	ids := strconv.Itoa(os.Getuid()) + ":" + strconv.Itoa(os.Getgid())
	cmd := exec.CommandContext(context.Background(), "/proc/self/exe", append([]string{insideStage, ids}, command...)...) //nolint:gosec // G204: noegress runs the command that its caller gives it
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{
		Cloneflags:  syscall.CLONE_NEWUSER | syscall.CLONE_NEWNET | syscall.CLONE_NEWNS,
		UidMappings: []syscall.SysProcIDMap{{ContainerID: 0, HostID: os.Getuid(), Size: 1}},
		GidMappings: []syscall.SysProcIDMap{{ContainerID: 0, HostID: os.Getgid(), Size: 1}},
	}
	return exitCode(cmd.Run())
}

func inside(ids string, command []string) int {
	var uid, gid int
	if _, err := fmt.Sscanf(ids, "%d:%d", &uid, &gid); err != nil {
		fmt.Fprintln(os.Stderr, "noegress: read user and group:", err)
		return 1
	}
	dns, err := isolate()
	if err != nil {
		fmt.Fprintln(os.Stderr, "noegress: set up the loopback-only network:", err)
		return 1
	}
	hostname, _ := os.Hostname()
	seen := &lookups{self: strings.ToLower(hostname)}
	go serveDNS(dns, seen)

	cmd := exec.CommandContext(context.Background(), command[0], command[1:]...) //nolint:gosec // G204: noegress runs the command that its caller gives it
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{
		Cloneflags:  syscall.CLONE_NEWUSER,
		UidMappings: []syscall.SysProcIDMap{{ContainerID: uid, HostID: 0, Size: 1}},
		GidMappings: []syscall.SysProcIDMap{{ContainerID: gid, HostID: 0, Size: 1}},
	}
	code := exitCode(cmd.Run())

	hosts := seen.outsideHosts()
	for _, host := range hosts {
		fmt.Fprintf(os.Stderr, "noegress: the command looked up %s, a host outside this machine\n", host)
	}
	if code == 0 && len(hosts) > 0 {
		return 1
	}
	return code
}

func isolate() (net.PacketConn, error) {
	if err := loopbackUp(); err != nil {
		return nil, fmt.Errorf("bring up lo: %w", err)
	}
	if err := unix.Mount("", "/", "", unix.MS_REC|unix.MS_PRIVATE, ""); err != nil {
		return nil, fmt.Errorf("make mounts private: %w", err)
	}
	dir, err := os.MkdirTemp("", "noegress-")
	if err != nil {
		return nil, err
	}
	files := map[string]string{
		"/etc/resolv.conf":   "nameserver 127.0.0.1\n",
		"/etc/nsswitch.conf": "hosts: files dns\n",
	}
	for target, content := range files {
		source := filepath.Join(dir, filepath.Base(target))
		if err := os.WriteFile(source, []byte(content), 0o600); err != nil {
			return nil, err
		}
		if err := unix.Mount(source, target, "", unix.MS_BIND, ""); err != nil {
			return nil, fmt.Errorf("bind %s: %w", target, err)
		}
	}
	return new(net.ListenConfig).ListenPacket(context.Background(), "udp", "127.0.0.1:53")
}

func loopbackUp() error {
	fd, err := unix.Socket(unix.AF_INET, unix.SOCK_DGRAM|unix.SOCK_CLOEXEC, 0)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	ifr, err := unix.NewIfreq("lo")
	if err != nil {
		return err
	}
	ifr.SetUint16(unix.IFF_UP | unix.IFF_LOOPBACK | unix.IFF_RUNNING)
	return unix.IoctlIfreq(fd, unix.SIOCSIFFLAGS, ifr)
}

func exitCode(err error) int {
	if err == nil {
		return 0
	}
	if exitErr, ok := errors.AsType[*exec.ExitError](err); ok && exitErr.ExitCode() >= 0 {
		return exitErr.ExitCode()
	}
	fmt.Fprintln(os.Stderr, "noegress:", err)
	return 1
}
