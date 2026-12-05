// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package update

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/Masterminds/semver/v3"
	"github.com/creativeprojects/go-selfupdate"
	selfupdateapply "github.com/creativeprojects/go-selfupdate/update"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/pkg/version"
)

const (
	releaseChecksumsAsset = "checksums.txt"
	releaseSignatureAsset = releaseChecksumsAsset + ".p384.sig"
	rollbackDocsURL       = "https://getqui.com/docs/getting-started/installation#roll-back-an-update"
)

var (
	ErrReleaseNotFound = errors.New("release not found")
	ErrNotNewer        = errors.New("release is not newer than the running version")
	ErrStableChannel   = errors.New("the Stable update channel takes no prerelease")
	ErrSwap            = errors.New("could not replace the binary")
)

var statBackup = os.Stat

type Config struct {
	Repository string
	Version    string
	BinaryPath string
	Channel    func() version.Channel
}

type Result struct {
	Version         string `json:"version"`
	RollbackCommand string `json:"rollbackCommand"`
	BackupError     string `json:"backupError"`
}

type Updater struct {
	config      Config
	source      selfupdate.Source
	certificate []byte
	progress    *progressTracker
}

func NewUpdater(config Config) *Updater {
	return &Updater{
		config:      config,
		certificate: releaseSigningCertificate,
		progress:    &progressTracker{current: Progress{Stage: StageIdle}},
	}
}

func (u *Updater) Progress() Progress {
	return u.progress.snapshot()
}

func (u *Updater) Run(ctx context.Context) error {
	current, err := semver.NewVersion(u.config.Version)
	if err != nil {
		return fmt.Errorf("could not parse version: %w", err)
	}

	binary, err := resolveBinaryPath()
	if err != nil {
		return fmt.Errorf("could not locate executable path: %w", err)
	}

	backup := backupPath(binary, current)
	updater, archive, err := u.newSelfUpdater(savePath(backup), u.config.Channel() == version.ChannelNightly)
	if err != nil {
		return err
	}

	latest, found, err := updater.DetectLatest(ctx, selfupdate.ParseSlug(u.config.Repository))
	if err != nil {
		return fmt.Errorf("error occurred while detecting version: %w", err)
	}
	if !found {
		return fmt.Errorf("latest version for %s/%s could not be found from github repository", u.config.Repository, u.config.Version)
	}

	if latest.LessOrEqual(u.config.Version) {
		fmt.Printf("Current binary is the latest version: %s\n", u.config.Version)
		return nil
	}

	result, err := swap(ctx, updater, archive, latest, binary, current)
	if err != nil {
		return fmt.Errorf("error occurred while updating binary: %w", err)
	}

	fmt.Printf("Successfully updated to version: %s\n", result.Version)
	printRollbackSteps(os.Stdout, result)
	return nil
}

func printRollbackSteps(w io.Writer, result Result) {
	if result.BackupError != "" {
		fmt.Fprintf(w, "Warning: %s, a rollback needs a manual download\n", result.BackupError)
		return
	}
	fmt.Fprintf(w, "To roll back, stop qui and run:\n%s\n", result.RollbackCommand)
	fmt.Fprintf(w, "If qui then refuses to start, it names the copy of the database to restore. The steps are at %s\n", rollbackDocsURL)
}

func (u *Updater) Install(ctx context.Context, tag string) (Result, error) {
	current, err := semver.NewVersion(u.config.Version)
	if err != nil {
		return Result{}, fmt.Errorf("could not parse version: %w", err)
	}

	target, err := semver.NewVersion(tag)
	if err != nil {
		return Result{}, fmt.Errorf("could not parse version %s: %w", tag, err)
	}
	nightly := u.config.Channel() == version.ChannelNightly
	if target.Prerelease() != "" && !nightly {
		return Result{}, fmt.Errorf("%w: %s", ErrStableChannel, tag)
	}

	updater, archive, err := u.newSelfUpdater(savePath(backupPath(u.config.BinaryPath, current)), nightly)
	if err != nil {
		return Result{}, err
	}

	u.progress.enter(StageChecking, 0)
	defer u.progress.enter(StageIdle, 0)
	release, found, err := updater.DetectVersion(ctx, selfupdate.ParseSlug(u.config.Repository), tag)
	if err != nil {
		return Result{}, fmt.Errorf("could not find release %s: %w", tag, err)
	}
	if !found {
		return Result{}, fmt.Errorf("%w: no release %s for %s/%s", ErrReleaseNotFound, tag, runtime.GOOS, runtime.GOARCH)
	}
	if release.LessOrEqual(current.String()) {
		return Result{}, fmt.Errorf("%w: %s is not newer than %s", ErrNotNewer, tag, current)
	}

	return swap(ctx, updater, archive, release, u.config.BinaryPath, current)
}

func swap(ctx context.Context, updater *selfupdate.Updater, archive *archiveSource, release *selfupdate.Release, binary string, current *semver.Version) (Result, error) {
	backup := backupPath(binary, current)
	if err := updater.UpdateTo(ctx, release, binary); err != nil {
		_, pathErr := errors.AsType[*os.PathError](err)
		_, linkErr := errors.AsType[*os.LinkError](err)
		if pathErr || linkErr || selfupdateapply.RollbackError(err) != nil {
			return Result{}, fmt.Errorf("%w: %w", ErrSwap, err)
		}
		return Result{}, err
	}

	result := Result{Version: release.Version()}
	if _, err := statBackup(backup); err != nil {
		result.BackupError = err.Error()
	} else {
		result.RollbackCommand = rollbackCommand(backup, binary)
		removeOlderBackups(binary, backup)
	}

	sibling := siblingPath(binary)
	_, err := os.Stat(sibling)
	if errors.Is(err, os.ErrNotExist) {
		return result, nil
	}
	siblingBackup := backupPath(sibling, current)
	var asset io.Reader
	if err == nil {
		asset, err = selfupdate.DecompressCommand(bytes.NewReader(archive.archive), release.AssetName, filepath.Base(sibling), runtime.GOOS, runtime.GOARCH)
	}
	if err == nil {
		err = selfupdateapply.Apply(asset, selfupdateapply.Options{TargetPath: sibling, OldSavePath: savePath(siblingBackup)})
	}
	if err != nil {
		return Result{}, fmt.Errorf("%w: replaced %s, but not %s: %w", ErrSwap, binary, sibling, err)
	}
	if result.RollbackCommand != "" {
		result.RollbackCommand += "\n" + rollbackCommand(siblingBackup, sibling)
	}
	removeOlderBackups(sibling, siblingBackup)
	return result, nil
}

func rollbackCommand(backup, binary string) string {
	if runtime.GOOS == "windows" {
		return fmt.Sprintf(`cmd /c move /Y "%s" "%s"`, backup, binary)
	}
	return "mv " + shellQuote(backup) + " " + shellQuote(binary)
}

func savePath(backup string) string {
	if _, err := os.Stat(backup); err == nil {
		return ""
	}
	return backup
}

func siblingPath(binary string) string {
	sibling := "qui-tray"
	if binaryName(binary) == "qui-tray" {
		sibling = "qui"
	}
	return filepath.Join(filepath.Dir(binary), sibling+filepath.Ext(binary))
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

func backupPath(binary string, current *semver.Version) string {
	return filepath.Join(filepath.Dir(binary), binaryName(binary)+"-v"+current.String()+backupSuffix())
}

func binaryName(binary string) string {
	return strings.TrimSuffix(filepath.Base(binary), filepath.Ext(binary))
}

func backupSuffix() string {
	if runtime.GOOS == "windows" {
		return ".bak.exe"
	}
	return ".bak"
}

func removeOlderBackups(binary, keep string) {
	dir := filepath.Dir(binary)
	entries, err := os.ReadDir(dir)
	if err != nil {
		log.Warn().Err(err).Str("dir", dir).Msg("could not list older backups")
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if matched, _ := filepath.Match(binaryName(binary)+"-v*"+backupSuffix(), name); !matched || name == filepath.Base(keep) || entry.IsDir() {
			continue
		}
		if err := os.Remove(filepath.Join(dir, name)); err != nil {
			log.Warn().Err(err).Str("path", filepath.Join(dir, name)).Msg("could not remove older backup")
		}
	}
}
