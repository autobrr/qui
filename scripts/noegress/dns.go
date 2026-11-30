// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build linux

package main

import (
	"maps"
	"net"
	"slices"
	"strings"
	"sync"

	"golang.org/x/net/dns/dnsmessage"
)

type lookups struct {
	self  string
	mu    sync.Mutex
	hosts map[string]struct{}
}

func (l *lookups) add(host string) {
	if host == l.self || !outsideHost(host) {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.hosts == nil {
		l.hosts = map[string]struct{}{}
	}
	l.hosts[host] = struct{}{}
}

func (l *lookups) outsideHosts() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return slices.Sorted(maps.Keys(l.hosts))
}

func outsideHost(host string) bool {
	tld := host
	if _, last, found := strings.CutLast(host, "."); found {
		tld = last
	}
	switch tld {
	case "localhost", "invalid", "test", "example":
		return false
	}
	return true
}

func noSuchHost(query []byte) (reply []byte, host string, err error) {
	var parser dnsmessage.Parser
	header, err := parser.Start(query)
	if err != nil {
		return nil, "", err
	}
	question, err := parser.Question()
	if err != nil {
		return nil, "", err
	}
	builder := dnsmessage.NewBuilder(nil, dnsmessage.Header{
		ID:                 header.ID,
		Response:           true,
		RecursionDesired:   header.RecursionDesired,
		RecursionAvailable: true,
		RCode:              dnsmessage.RCodeNameError,
	})
	if err := builder.StartQuestions(); err != nil {
		return nil, "", err
	}
	if err := builder.Question(question); err != nil {
		return nil, "", err
	}
	reply, err = builder.Finish()
	return reply, strings.ToLower(strings.TrimSuffix(question.Name.String(), ".")), err
}

func serveDNS(conn net.PacketConn, seen *lookups) {
	buf := make([]byte, 65535)
	for {
		n, addr, err := conn.ReadFrom(buf)
		if err != nil {
			return
		}
		reply, host, err := noSuchHost(buf[:n])
		if err != nil {
			continue
		}
		seen.add(host)
		_, _ = conn.WriteTo(reply, addr)
	}
}
