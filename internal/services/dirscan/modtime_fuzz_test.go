// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package dirscan

import (
	"slices"
	"testing"
	"time"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
)

func FuzzBuildTrackedFileUpsertComparesModTimeInWholeSeconds(f *testing.F) {
	f.Add(uint64(1782907200), uint32(123456789), uint32(0), int16(0), int16(0), int64(100), int8(0), int8(0))
	f.Add(uint64(1782907200), uint32(0), uint32(123456789), int16(0), int16(0), int64(100), int8(0), int8(0))
	f.Add(uint64(1782907200), uint32(999999999), uint32(1), int16(-480), int16(0), int64(100), int8(0), int8(0))
	f.Add(uint64(1782907200), uint32(500), uint32(500), int16(330), int16(-300), int64(1<<40), int8(0), int8(0))
	f.Add(uint64(1782907200), uint32(123456789), uint32(123456789), int16(0), int16(0), int64(100), int8(1), int8(0))
	f.Add(uint64(1782907200), uint32(123456789), uint32(123456789), int16(0), int16(0), int64(100), int8(0), int8(1))
	f.Add(uint64(0), uint32(0), uint32(0), int16(0), int16(0), int64(0), int8(-1), int8(0))
	f.Fuzz(func(t *testing.T, secs uint64, scannedNanos, storedNanos uint32, scannedZone, storedZone int16, size int64, secondDelta, sizeDelta int8) {
		scannedLoc := time.FixedZone("scanned", int(scannedZone)%(18*60)*60)
		storedLoc := time.FixedZone("stored", int(storedZone)%(18*60)*60)
		scannedTime := time.Unix(int64(secs%(1<<34)), int64(scannedNanos%1e9)).In(scannedLoc)
		storedTime := scannedTime.UTC().Truncate(time.Second).
			Add(time.Duration(secondDelta)*time.Second + time.Duration(storedNanos%1e9)).
			In(storedLoc)

		existing := &models.DirScanFile{
			FilePath:           "/data/movies/movie.mkv",
			FileSize:           size,
			FileModTime:        storedTime,
			Status:             models.DirScanFileStatusNoMatch,
			SearchedIndexerIDs: []int{1},
		}
		idx := &trackedFilesIndex{
			byPath:   map[string]*models.DirScanFile{existing.FilePath: existing},
			byFileID: map[fsops.FileKey]*models.DirScanFile{},
		}
		scanned := &ScannedFile{Path: existing.FilePath, Size: size + int64(sizeDelta), ModTime: scannedTime}

		fileModel, err := buildTrackedFileUpsert(1, scanned, idx, &seedingIndex{}, nil)
		if err != nil {
			t.Fatalf("buildTrackedFileUpsert: %v", err)
		}
		unchanged := secondDelta == 0 && sizeDelta == 0
		wantStatus, wantIndexers := models.DirScanFileStatusPending, []int(nil)
		if unchanged {
			wantStatus, wantIndexers = models.DirScanFileStatusNoMatch, []int{1}
		}
		if fileModel.Status != wantStatus || !slices.Equal(fileModel.SearchedIndexerIDs, wantIndexers) {
			t.Fatalf("stored %s size %d, scanned %s size %d: status %q indexers %v, want %q %v",
				storedTime.Format(time.RFC3339Nano), existing.FileSize, scannedTime.Format(time.RFC3339Nano), scanned.Size,
				fileModel.Status, fileModel.SearchedIndexerIDs, wantStatus, wantIndexers)
		}
	})
}
