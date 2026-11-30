// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build linux

package main

import (
	"net"
	"testing"
)

func TestPostgresIntegrationReachesOutOnPurpose(t *testing.T) {
	_, _ = net.DefaultResolver.LookupHost(t.Context(), "api.tvmaze.com")
}
