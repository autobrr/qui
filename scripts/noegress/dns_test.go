// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build linux

package main

import (
	"context"
	"errors"
	"net"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestServeDNSAnswersNoSuchHostAndNamesOnlyOutsideHosts(t *testing.T) {
	t.Parallel()

	conn, err := new(net.ListenConfig).ListenPacket(t.Context(), "udp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = conn.Close() })
	seen := &lookups{self: "ip-10-0-131-102"}
	go serveDNS(conn, seen)

	resolver := &net.Resolver{
		PreferGo: true,
		Dial: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return new(net.Dialer).DialContext(ctx, "udp", conn.LocalAddr().String())
		},
	}
	for _, host := range []string{"API.TVMaze.com.", "cdn.tracker.example.invalid.", "fixture.test.", "app.localhost.", "www.example.", "IP-10-0-131-102."} {
		_, err := resolver.LookupNetIP(t.Context(), "ip4", host)
		dnsErr, ok := errors.AsType[*net.DNSError](err)
		require.True(t, ok, "%s: %v", host, err)
		require.True(t, dnsErr.IsNotFound, "%s: %v", host, err)
	}

	require.Equal(t, []string{"api.tvmaze.com"}, seen.outsideHosts())
}
