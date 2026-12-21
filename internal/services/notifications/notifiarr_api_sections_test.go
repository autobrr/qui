// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package notifications

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func torrentWithZeroStats(timestamp time.Time) *notifiarrAPITorrent {
	var (
		eta                                    int64
		progress, ratio                        float64
		total, downloaded, left, dl, ul, seeds int64
		leechs                                 int64
	)
	estimated := timestamp
	return &notifiarrAPITorrent{
		EtaSeconds:            &eta,
		EstimatedCompletionAt: &estimated,
		Progress:              &progress,
		Ratio:                 &ratio,
		TotalSizeBytes:        &total,
		DownloadedBytes:       &downloaded,
		AmountLeftBytes:       &left,
		DlSpeedBps:            &dl,
		UpSpeedBps:            &ul,
		NumSeeds:              &seeds,
		NumLeechs:             &leechs,
	}
}

func TestBuildNotifiarrAPIDataSections(t *testing.T) {
	t.Parallel()

	ptr := func(v int) *int { return &v }
	ptr64 := func(v int64) *int64 { return &v }
	str := func(v string) *string { return &v }

	tests := []struct {
		name            string
		event           Event
		message         string
		wantTorrent     func(timestamp time.Time) *notifiarrAPITorrent
		wantBackup      *notifiarrAPIBackup
		wantDirScan     *notifiarrAPIDirScan
		wantOrphan      *notifiarrAPIOrphan
		wantDescription string
	}{
		{
			name:  "event without torrent or run data omits each section",
			event: Event{Type: EventSystemNotice},
		},
		{
			name:  "torrent name alone gives torrent context",
			event: Event{Type: EventSystemNotice, TorrentName: "Example.Show.S01E01.1080p.WEB-GRP"},
			wantTorrent: func(timestamp time.Time) *notifiarrAPITorrent {
				torrent := torrentWithZeroStats(timestamp)
				torrent.Name = str("Example.Show.S01E01.1080p.WEB-GRP")
				return torrent
			},
		},
		{
			name:  "torrent hash alone gives torrent context",
			event: Event{Type: EventSystemNotice, TorrentHash: "abcdef0123456789abcdef0123456789abcdef01"},
			wantTorrent: func(timestamp time.Time) *notifiarrAPITorrent {
				torrent := torrentWithZeroStats(timestamp)
				torrent.Hash = str("abcdef0123456789abcdef0123456789abcdef01")
				return torrent
			},
		},
		{
			name: "positive run counts are set",
			event: Event{
				Type:                     EventSystemNotice,
				BackupKind:               models.BackupRunKindManual,
				BackupRunID:              11,
				BackupTorrentCount:       5,
				DirScanRunID:             12,
				DirScanMatchesFound:      3,
				DirScanTorrentsAdded:     2,
				OrphanScanRunID:          13,
				OrphanScanFilesDeleted:   4,
				OrphanScanFoldersDeleted: 1,
			},
			wantBackup:  &notifiarrAPIBackup{Kind: str("manual"), RunID: ptr64(11), TorrentCount: ptr(5)},
			wantDirScan: &notifiarrAPIDirScan{RunID: ptr64(12), MatchesFound: ptr(3), TorrentsAdded: ptr(2)},
			wantOrphan:  &notifiarrAPIOrphan{RunID: ptr64(13), FilesDeleted: ptr(4), FoldersDeleted: ptr(1)},
		},
		{
			name:            "structured message keeps its parsed description",
			event:           Event{Type: EventSystemNotice},
			message:         "Torrent: Example.Show.S01E01.1080p.WEB-GRP\nCategory: tv",
			wantDescription: "Example.Show.S01E01.1080p.WEB-GRP",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			svc := &Service{}
			data := svc.buildNotifiarrAPIData(context.Background(), tt.event, "title", tt.message)

			var wantTorrent *notifiarrAPITorrent
			if tt.wantTorrent != nil {
				wantTorrent = tt.wantTorrent(data.Timestamp)
			}
			require.Equal(t, wantTorrent, data.Torrent)
			require.Equal(t, tt.wantBackup, data.Backup)
			require.Equal(t, tt.wantDirScan, data.DirScan)
			require.Equal(t, tt.wantOrphan, data.OrphanScan)
			require.Equal(t, tt.wantDescription, data.Description)
		})
	}
}
