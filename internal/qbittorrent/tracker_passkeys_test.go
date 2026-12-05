// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCleanTrackerMessageRemovesEveryPassKeyForm(t *testing.T) {
	t.Parallel()
	announce := []string{"https://tracker.example.invalid/f00dfeedcafe1234/announce?torrent_pass=beefbeefbeef5678", "https://third.example.invalid/announce?key=c0de%2Bd00d%3D99&uid=7a7b", "https://member:hunter22pw@fourth.example.invalid/announce"}
	for _, tc := range []struct{ name, in, want string }{
		{"https URL", "Torrent not registered, see https://tracker.example.invalid/f00dfeedcafe1234/announce", "Torrent not registered, see"},
		{"address without a scheme", "failed for //tracker.example.invalid/secret999", "failed for"},
		{"bare path key", "passkey f00dfeedcafe1234 is not registered", "passkey is not registered"},
		{"encoded query key", "key c0de%2Bd00d%3D99 is not valid", "key is not valid"},
		{"decoded query key", "key c0de+d00d=99 is not valid", "key is not valid"},
		{"four characters", "uid 7a7b unknown", "uid unknown"},
		{"announce password", "login hunter22pw failed", "login failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			require.Equal(t, tc.want, CleanTrackerMessage(tc.in, announce))
		})
	}
}
