// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
)

func TestTheSavePathsOfTheSourceNeedOneFolderOnTheTarget(t *testing.T) {
	const noCommonFolder = "have no common folder below the root of the filesystem"
	for _, tc := range []struct {
		name   string
		target fsops.PathDialect
		saves  []string
		folder string
		reason string
	}{
		{name: "a Windows path on a POSIX target", target: fsops.SlashPaths, saves: []string{`C:\Data\tv`}, reason: `The save path "C:\\Data\\tv" on home is not an absolute path.`},
		{name: "a POSIX path on a Windows target", target: fsops.WindowsPaths, saves: []string{"/data/tv"}, reason: `The save path "/data/tv" on home is not an absolute path.`},
		{name: "a relative cross-seed", target: fsops.SlashPaths, saves: []string{"/data/tv", "data/tv"}, reason: `The save path "data/tv" on home is not an absolute path.`},
		{name: "one torrent", target: fsops.SlashPaths, saves: []string{"/data/tv/"}, folder: "/data/tv"},
		{name: "a cross-seed in a folder below", target: fsops.SlashPaths, saves: []string{"/data/tv/Show", "/data/tv"}, folder: "/data/tv"},
		{name: "two POSIX folders side by side", target: fsops.SlashPaths, saves: []string{"/data/tv/a", "/data/tv/b"}, folder: "/data/tv"},
		{name: "two Windows folders side by side", target: fsops.WindowsPaths, saves: []string{`D:\tv\a`, `D:\tv\b`}, folder: `D:\tv`},
		{name: "two folders of one share", target: fsops.WindowsPaths, saves: []string{`\\nas\media\tv\a`, `\\nas\media\tv\b`}, folder: `\\nas\media\tv`},
		{name: "one torrent at the root", target: fsops.SlashPaths, saves: []string{"/"}, folder: "/"},
		{name: "one torrent at the root of a drive", target: fsops.WindowsPaths, saves: []string{`D:\`}, folder: `D:\`},
		{name: "POSIX folders that meet at the root", target: fsops.SlashPaths, saves: []string{"/data/tv", "/data/tv", "/mnt/tv"},
			reason: `Show 0 and Show 2 share files, but their save paths "/data/tv" and "/mnt/tv" have no common folder below the root of the filesystem.`},
		{name: "two drives", target: fsops.WindowsPaths, saves: []string{`D:\tv`, `E:\tv`}, reason: noCommonFolder},
		{name: "Windows folders that meet at the root of the drive", target: fsops.WindowsPaths, saves: []string{`D:\tv`, `D:\film`}, reason: noCommonFolder},
		{name: "two shares", target: fsops.WindowsPaths, saves: []string{`\\nas\tv\a`, `\\nas\film\a`}, reason: noCommonFolder},
	} {
		t.Run(tc.name, func(t *testing.T) {
			group := make([]*source, len(tc.saves))
			for i, save := range tc.saves {
				group[i] = &source{torrent: qbt.Torrent{Name: fmt.Sprintf("Show %d", i), SavePath: save}}
			}

			folder, err := folderOfGroup(tc.target, group, &models.Instance{Name: "home"})

			if tc.reason == "" {
				require.NoError(t, err)
				require.Equal(t, tc.folder, folder)
				return
			}
			refusal, ok := errors.AsType[*RefusalError](err)
			require.True(t, ok, "want a refusal, got %v", err)
			require.Contains(t, refusal.Reason, tc.reason)
			if strings.Contains(tc.reason, noCommonFolder) {
				require.Contains(t, refusal.Reason, `Give a save path, or turn off "Move its cross-seeds too" to leave the cross-seeds on the source.`)
			}
		})
	}
}
