// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"fmt"
	"slices"
	"sync"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/externalprograms"
	"github.com/autobrr/qui/pkg/infohash"
	"github.com/autobrr/qui/pkg/sharedextents"
)

const testProgramID = 7

type programRecorder struct {
	mu   sync.Mutex
	runs []string
}

func (r *programRecorder) Execute(_ context.Context, req externalprograms.ExecuteRequest) externalprograms.ExecuteResult {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.runs = append(r.runs, programRun(req.ProgramID, req.InstanceID, req.Torrent.Hash))
	return externalprograms.SuccessResult("ran")
}

func (r *programRecorder) ran() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.runs)
}

func programRun(programID, instanceID int, hash string) string {
	return fmt.Sprintf("program %d on instance %d for %s", programID, instanceID, hash)
}

type listsTorrentAfterAttempt struct {
	serviceSync
	torrent   qbt.Torrent
	attempted bool
}

func (l *listsTorrentAfterAttempt) AddTorrent(ctx context.Context, instanceID int, data []byte, options map[string]string) (*qbt.TorrentAddResponse, error) {
	l.attempted = true
	return l.serviceSync.AddTorrent(ctx, instanceID, data, options)
}

func (l *listsTorrentAfterAttempt) listed(hashes []infohash.Hash) bool {
	return l.attempted && slices.ContainsFunc(hashes, func(h infohash.Hash) bool { return h.Is(l.torrent.Hash) })
}

func (l *listsTorrentAfterAttempt) GetTorrentRefs(ctx context.Context, instanceID int, filter qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error) {
	if l.listed(filter.Hashes) {
		return testTorrentRefs([]qbt.Torrent{l.torrent}), nil
	}
	return l.serviceSync.GetTorrentRefs(ctx, instanceID, filter)
}

func (l *listsTorrentAfterAttempt) HasTorrentByAnyHash(ctx context.Context, instanceID int, hashes []infohash.Hash) (*qbt.Torrent, bool, error) {
	if l.listed(hashes) {
		torrent := l.torrent
		return &torrent, true, nil
	}
	return l.serviceSync.HasTorrentByAnyHash(ctx, instanceID, hashes)
}

func TestNewServiceFillsMediaInfoReadAndPlatformReflinkCheck(t *testing.T) {
	svc := testService(t, Parts{})

	require.NotNil(t, svc.analyzeMediaFile)
	require.Equal(t, sharedextents.Supported, svc.filesShareAllocation != nil, "the reflink check is there exactly when the platform has one")
}
