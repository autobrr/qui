// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package update

import (
	"bytes"
	"context"
	_ "embed"
	"fmt"
	"io"

	"github.com/creativeprojects/go-selfupdate"
)

//go:embed release_signing_cert.pem
var releaseSigningCertificate []byte

func (u *Updater) newSelfUpdater(backup string, prerelease bool) (*selfupdate.Updater, *archiveSource, error) {
	validator, err := newReleaseValidator(u.certificate)
	if err != nil {
		return nil, nil, err
	}

	source := u.source
	if source == nil {
		if source, err = selfupdate.NewGitHubSource(selfupdate.GitHubConfig{}); err != nil {
			return nil, nil, fmt.Errorf("could not create GitHub source: %w", err)
		}
	}
	archive := &archiveSource{Source: source, progress: u.progress}
	updater, err := selfupdate.NewUpdater(selfupdate.Config{
		Source:      archive,
		Validator:   validator,
		OldSavePath: backup,
		Prerelease:  prerelease,
	})
	if err != nil {
		return nil, nil, fmt.Errorf("could not create updater: %w", err)
	}

	return updater, archive, nil
}

type archiveSource struct {
	selfupdate.Source
	archive  []byte
	progress *progressTracker
}

func (s *archiveSource) DownloadReleaseAsset(ctx context.Context, rel *selfupdate.Release, assetID int64) (io.ReadCloser, error) {
	body, err := s.Source.DownloadReleaseAsset(ctx, rel, assetID)
	if err != nil || assetID != rel.AssetID {
		return body, err
	}
	defer body.Close()
	s.progress.enter(StageDownloading, int64(rel.AssetByteSize))
	s.archive, err = io.ReadAll(countingReader{Reader: body, progress: s.progress})
	s.progress.enter(StageInstalling, 0)
	return io.NopCloser(bytes.NewReader(s.archive)), err
}

func newReleaseValidator(certificate []byte) (_ selfupdate.Validator, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("could not initialize release validator: %v", r)
		}
	}()

	signature := releaseSignature{new(selfupdate.ECDSAValidator).WithPublicKey(certificate)}
	return new(selfupdate.PatternValidator).
		Add(releaseChecksumsAsset, signature).
		Add("*", &selfupdate.ChecksumValidator{UniqueFilename: releaseChecksumsAsset}).
		SkipValidation("*.sig"), nil
}

type releaseSignature struct {
	*selfupdate.ECDSAValidator
}

func (releaseSignature) GetValidationAssetName(string) string {
	return releaseSignatureAsset
}
