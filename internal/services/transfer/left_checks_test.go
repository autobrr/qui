// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
)

func TestALaterTransferComparesEachPieceThatALinkedFileSharesWithACopiedFile(t *testing.T) {
	r := newLeftRig(t)
	pack := packOf(t,
		qbtstub.ContentFile{Path: episode1, Data: numbered("E01", 40)},
		qbtstub.ContentFile{Path: episode2, Data: numbered("E02", 36)})
	r.seed(pack)
	folder := filepath.Join(r.srcDir, "links", showName)
	require.NoError(t, os.MkdirAll(folder, 0o755))
	require.NoError(t, os.Link(filepath.Join(r.srcDir, showName, episode2), filepath.Join(folder, episode2)))
	first := qbtstub.ContentFile{Path: "A.nfo", Data: numbered("NFO", 10)}
	last := qbtstub.ContentFile{Path: extra, Data: numbered("END", 10)}
	for _, f := range []qbtstub.ContentFile{first, last} {
		require.NoError(t, os.WriteFile(filepath.Join(folder, f.Path), f.Data, 0o600))
	}
	data, crossSeed := qbtstub.NewContentTorrent(t, showName, 16, first, qbtstub.ContentFile{Path: episode2, Data: pack.files[episode2]}, last)
	r.src.Seed(data, r.srcPath("links"))
	r.movePackAndLeave(pack, transfer.AfterRemoveWithFiles)
	changed := append([]byte(nil), pack.files[episode2]...)
	copy(changed[len(changed)-4:], "XXXX")
	require.NoError(t, os.WriteFile(r.moved(episode2), changed, 0o600))

	record := r.run(r.laterRequest(crossSeed))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Contains(t, logOf(record), "The link of "+showName+"/"+episode2+" on homelab differs from the file on seedbox")
	require.Equal(t, string(pack.files[episode2]), string(must(os.ReadFile(r.landed(episode2)))))
}
