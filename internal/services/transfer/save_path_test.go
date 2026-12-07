// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func (r *rig) savedAt(server *qbtstub.Server, hash string) (savePath string, managed bool) {
	r.t.Helper()
	server.Edit(hash, func(t *qbtstub.Torrent) { savePath, managed = t.SavePath, t.AutoTMM })
	return savePath, managed
}

func TestTransferGivesEachTorrentTheSavePathOfTheSource(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	r.dst.AutoManagement = true
	s := newShow(t, showName)
	r.seed(s)
	episode := r.seedEpisode(s)
	req := r.request(s)
	req.Hash = episode
	req.Placement.SavePath = transfer.Given(r.srcPath(showName))
	given, err := r.svc.Preview(t.Context(), req)
	require.NoError(t, err)
	require.Equal(t, []string{r.srcPath(showName, showName), r.srcPath(showName)}, []string{given.Members[0].Placement.SavePath, given.Members[1].Placement.SavePath},
		"the save path of the picked torrent, given as a value, is the folder of the whole group, so each torrent lands one folder too deep")
	req.Placement.SavePath = transfer.FromSource()

	record := r.run(req)

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, transfer.WayNone, record.Way)
	require.Len(t, record.Members, 2)
	for hash, want := range map[string]string{s.hash: r.srcPath(), episode: r.srcPath(showName)} {
		savePath, managed := r.savedAt(r.dst, hash)
		require.Equal(t, want, savePath, "each torrent lands at its own save path of the source")
		require.False(t, managed, "a save path that is not the folder of the category stays on manual management")
	}
	require.Equal(t, contents(s, showName), tree(t, r.srcDir), "no file moves")
	require.Empty(t, tree(t, r.dstDir))
}

func TestRetryReadsTheSavePathOfTheSourceAgain(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	s := newShow(t, showName)
	r.seed(s)
	r.dst.Reject = http.StatusInternalServerError
	req := r.request(s)
	req.Placement.SavePath = transfer.FromSource()
	failed := r.run(req)
	require.NoError(t, r.svc.Cancel(t.Context(), failed.ID))
	r.svc.Wait()
	require.Equal(t, transfer.StateCancelled, r.get(failed.ID).State)
	r.dst.Reject = 0
	moved := filepath.Join(r.srcDir, "moved")
	require.NoError(t, os.MkdirAll(moved, 0o755))
	require.NoError(t, os.Rename(filepath.Join(r.srcDir, showName), filepath.Join(moved, showName)))
	r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.SavePath = r.srcPath("moved") })

	id, err := r.svc.Retry(t.Context(), failed.ID)
	require.NoError(t, err)
	r.svc.Wait()

	record := r.get(id)
	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, transfer.WayNone, record.Way)
	savePath, _ := r.savedAt(r.dst, s.hash)
	require.Equal(t, r.srcPath("moved"), savePath, "Retry lands the torrent at the save path that the source has now")
}
