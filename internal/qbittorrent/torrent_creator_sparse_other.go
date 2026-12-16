// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

//go:build !windows

package qbittorrent

import "os"

func markSparse(*os.File) error { return nil }
