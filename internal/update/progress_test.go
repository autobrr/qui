// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package update

import (
	"context"
	"io"
	"testing"

	"github.com/creativeprojects/go-selfupdate"
	"github.com/stretchr/testify/require"
)

type watchedSource struct {
	*fakeSource
	listed    func()
	midway    func(name string)
	requested func(name string)
}

func (s *watchedSource) ListReleases(ctx context.Context, repo selfupdate.Repository) ([]selfupdate.SourceRelease, error) {
	s.listed()
	return s.fakeSource.ListReleases(ctx, repo)
}

func (s *watchedSource) DownloadReleaseAsset(ctx context.Context, rel *selfupdate.Release, assetID int64) (io.ReadCloser, error) {
	name := assetName(s.fakeSource, assetID)
	s.requested(name)
	body, err := s.fakeSource.DownloadReleaseAsset(ctx, rel, assetID)
	if err != nil {
		return nil, err
	}
	data, err := io.ReadAll(body)
	if err != nil {
		return nil, err
	}
	half := len(data) / 2
	return io.NopCloser(&splitReader{first: data[:half], rest: data[half:], between: func() { s.midway(name) }}), nil
}

func assetName(s *fakeSource, assetID int64) string {
	for _, r := range s.releases {
		for _, a := range r.assets {
			if a.id == assetID {
				return a.name
			}
		}
	}
	return ""
}

type splitReader struct {
	first, rest []byte
	between     func()
	reads       int
}

func (r *splitReader) Read(b []byte) (int, error) {
	r.reads++
	switch r.reads {
	case 1:
		return copy(b, r.first), nil
	case 2:
		r.between()
		return copy(b, r.rest), nil
	}
	return 0, io.EOF
}

func TestInstallReportsEachStageWhileItRuns(t *testing.T) {
	f := newInstallFixture(t)
	archive := f.source.releases[1].assets[0]
	var listed Progress
	midway := map[string]Progress{}
	requested := map[string]Progress{}
	f.updater.source = &watchedSource{
		fakeSource: f.source,
		listed:     func() { listed = f.updater.Progress() },
		midway:     func(name string) { midway[name] = f.updater.Progress() },
		requested:  func(name string) { requested[name] = f.updater.Progress() },
	}

	_, err := f.updater.Install(t.Context(), "v1.31.0")
	require.NoError(t, err)

	total := int64(len(archive.data))
	require.Equal(t, Progress{Stage: StageChecking}, listed)
	require.Equal(t, Progress{Stage: StageChecking}, requested[archive.name])
	require.Equal(t, Progress{Stage: StageDownloading, ReceivedBytes: total / 2, TotalBytes: total}, midway[archive.name])
	require.Equal(t, Progress{Stage: StageInstalling}, requested[releaseChecksumsAsset])
	require.Equal(t, Progress{Stage: StageInstalling}, midway[releaseChecksumsAsset+".sig"])
	require.Equal(t, Progress{Stage: StageIdle}, f.updater.Progress())
}

func TestInstallGoesBackToIdleAfterAFailure(t *testing.T) {
	tests := []struct {
		name  string
		tag   string
		setup func(f installFixture)
		want  error
	}{
		{name: "not newer", tag: "v1.30.0", want: ErrNotNewer},
		{name: "bad signature", tag: "v1.31.0", want: selfupdate.ErrECDSAValidationFailed, setup: func(f installFixture) {
			other, _ := generateECDSACertificate(t)
			f.updater.certificate = other
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := newInstallFixture(t)
			if tt.setup != nil {
				tt.setup(f)
			}

			_, err := f.updater.Install(t.Context(), tt.tag)
			require.ErrorIs(t, err, tt.want)
			require.Equal(t, Progress{Stage: StageIdle}, f.updater.Progress())
		})
	}
}
