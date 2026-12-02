// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/Masterminds/semver/v3"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/buildinfo"
	"github.com/autobrr/qui/internal/fsops"
)

type PreMigrationCopy struct {
	Path  string
	Bytes int64
	Err   error
}

const (
	copyPrefix            = "qui-"
	copySuffix            = ".db"
	unversionedCopyPrefix = copyPrefix + "unversioned-"
	tempCopyPrefix        = ".qui-pre-migration-"
	tempCopyPattern       = tempCopyPrefix + "*.tmp"
	staleTempCopyAge      = 24 * time.Hour

	restoredTransferReason = "qui restored an older copy of the database"
)

var tempCopySidecars = []string{"", "-journal", "-wal", "-shm"}

type copyFile struct {
	name    string
	version *semver.Version
	date    time.Time
	stable  bool
}

func preMigrationCopyName(record versionRecord, now time.Time) string {
	date := now.UTC().Format(time.DateOnly)
	switch {
	case !record.found:
		return copyPrefix + date + copySuffix
	case record.lastStable != "":
		return copyPrefix + "v" + record.lastStable + copySuffix
	}
	if v, err := semver.NewVersion(record.lastOpened); err == nil {
		return copyPrefix + "v" + v.String() + copySuffix
	}
	return unversionedCopyPrefix + date + copySuffix
}

func IsPreMigrationCopy(name string) bool {
	if strings.HasPrefix(name, tempCopyPrefix) {
		return true
	}
	_, ok := parseCopyName(name)
	return ok
}

func parseCopyName(name string) (copyFile, bool) {
	rest, ok := strings.CutPrefix(name, copyPrefix)
	if !ok {
		return copyFile{}, false
	}
	rest, ok = strings.CutSuffix(rest, copySuffix)
	if !ok {
		return copyFile{}, false
	}
	if date, ok := strings.CutPrefix(rest, "unversioned-"); ok {
		day, err := time.Parse(time.DateOnly, date)
		return copyFile{name: name, date: day}, err == nil
	}
	if version, ok := strings.CutPrefix(rest, "v"); ok {
		v, err := semver.NewVersion(version)
		if err != nil {
			return copyFile{}, false
		}
		return copyFile{name: name, version: v, stable: buildinfo.IsRelease(version)}, true
	}
	day, err := time.Parse(time.DateOnly, rest)
	return copyFile{name: name, date: day, stable: true}, err == nil
}

func newestStableCopy(copies []copyFile) string {
	var newest *copyFile
	for i := range copies {
		c := &copies[i]
		if !c.stable {
			continue
		}
		switch {
		case newest == nil:
			newest = c
		case c.version != nil && (newest.version == nil || c.version.GreaterThan(newest.version)):
			newest = c
		case c.version == nil && newest.version == nil && c.date.After(newest.date):
			newest = c
		}
	}
	if newest == nil {
		return ""
	}
	return newest.name
}

func (db *DB) preMigrationCopyDir() string {
	return filepath.Dir(db.sqlitePath)
}

func (db *DB) takePreMigrationCopy(ctx context.Context, name string) PreMigrationCopy {
	dir := db.preMigrationCopyDir()
	path := filepath.Join(dir, name)
	databaseBytes, _ := fileSize(db.sqlitePath)
	log.Info().Str("path", path).Int64("databaseBytes", databaseBytes).Msg("Saving a copy of the database before the migration")
	started := time.Now()
	size, err := db.writePreMigrationCopy(ctx, dir, path)
	if err != nil {
		log.Warn().Err(err).Str("path", path).Msg("Could not save a copy of the database before the migration. qui migrates it anyway, so there is no way back to the previous version")
		return PreMigrationCopy{Path: path, Err: err}
	}
	log.Info().Str("path", path).Int64("bytes", size).Dur("took", time.Since(started)).Msg("Saved a copy of the database before the migration")
	removeOtherCopies(dir, name)
	return PreMigrationCopy{Path: path, Bytes: size}
}

func (db *DB) writePreMigrationCopy(ctx context.Context, dir, path string) (int64, error) {
	if err := db.checkCopySpace(ctx); err != nil {
		return 0, err
	}
	tmp, err := os.CreateTemp(dir, tempCopyPattern)
	if err != nil {
		return 0, fmt.Errorf("create the temporary copy: %w", err)
	}
	tmpPath := tmp.Name()
	renamed := false
	defer func() {
		if !renamed {
			removeTempCopy(tmpPath)
		}
	}()
	if err := tmp.Close(); err != nil {
		return 0, fmt.Errorf("close the temporary copy: %w", err)
	}
	if err := db.vacuumInto(ctx, dir, tmpPath); err != nil {
		return 0, err
	}
	if err := db.failUnfinishedTransfers(ctx, tmpPath); err != nil {
		return 0, err
	}
	size, err := syncFile(tmpPath)
	if err != nil {
		return 0, err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return 0, fmt.Errorf("rename the temporary copy: %w", err)
	}
	renamed = true
	if err := syncDir(dir); err != nil {
		return 0, err
	}
	return size, nil
}

func (db *DB) vacuumInto(ctx context.Context, dir, target string) error {
	reset, err := db.useTempStoreDirectory(ctx, dir)
	if err != nil {
		return err
	}
	defer reset()
	if _, err := db.writerConn.ExecContext(ctx, "VACUUM INTO ?", target); err != nil {
		return fmt.Errorf("copy the database: %w", err)
	}
	return nil
}

func (db *DB) failUnfinishedTransfers(ctx context.Context, path string) (err error) {
	conn, err := db.writerConn.Conn(ctx)
	if err != nil {
		return fmt.Errorf("open a connection for the copy: %w", err)
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, "ATTACH DATABASE ? AS pre_migration_copy", path); err != nil {
		return fmt.Errorf("attach the copy: %w", err)
	}
	defer func() {
		if _, detachErr := conn.ExecContext(context.WithoutCancel(ctx), "DETACH DATABASE pre_migration_copy"); detachErr != nil {
			err = errors.Join(err, fmt.Errorf("detach the copy: %w", detachErr))
		}
	}()
	var mode string
	if err := conn.QueryRowContext(ctx, "PRAGMA pre_migration_copy.journal_mode = DELETE").Scan(&mode); err != nil {
		return fmt.Errorf("set the journal mode of the copy: %w", err)
	}
	var transferTables int
	if err := conn.QueryRowContext(ctx, `SELECT COUNT(*) FROM pre_migration_copy.sqlite_master
			WHERE type = 'table' AND name = 'torrent_transfers'`).Scan(&transferTables); err != nil {
		return fmt.Errorf("read the tables of the copy: %w", err)
	}
	if transferTables == 0 {
		return nil
	}
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin the end of the Transfers in the copy: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `DELETE FROM pre_migration_copy.torrent_transfer_claims WHERE transfer_id IN
			(SELECT id FROM pre_migration_copy.torrent_transfers WHERE finished_at IS NULL)`); err != nil {
		return fmt.Errorf("release the torrents of the Transfers in the copy: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE pre_migration_copy.torrent_transfers
			SET state = 'failed', failure_class = 'permanent', failure_reason = ?, finished_at = CURRENT_TIMESTAMP
			WHERE finished_at IS NULL`, restoredTransferReason); err != nil {
		return fmt.Errorf("fail the Transfers in the copy: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit the end of the Transfers in the copy: %w", err)
	}
	return nil
}

type copySpace struct {
	databaseBytes int64
	disk          *fsops.StatfsResult
}

func (db *DB) readCopySpace(ctx context.Context) (copySpace, error) {
	size, err := fileSize(db.sqlitePath)
	if err != nil {
		return copySpace{}, fmt.Errorf("read the size of the database: %w", err)
	}
	disk, err := db.statfs(ctx, db.preMigrationCopyDir())
	if err != nil {
		return copySpace{}, fmt.Errorf("read free disk space: %w", err)
	}
	return copySpace{databaseBytes: size, disk: disk}, nil
}

func (s copySpace) fits() bool {
	return s.disk.BytesAvailable-s.databaseBytes >= LowDiskLimit(s.disk.BytesTotal)
}

type PreMigrationCopySpace struct {
	Fits      bool  `json:"fits"`
	FreeBytes int64 `json:"freeBytes"`
}

func (db *DB) PreMigrationCopySpace(ctx context.Context) (PreMigrationCopySpace, error) {
	space, err := db.readCopySpace(ctx)
	if err != nil {
		return PreMigrationCopySpace{}, err
	}
	return PreMigrationCopySpace{Fits: space.fits(), FreeBytes: space.disk.BytesAvailable}, nil
}

func (db *DB) checkCopySpace(ctx context.Context) error {
	space, err := db.readCopySpace(ctx)
	if err != nil {
		return err
	}
	if !space.fits() {
		return fmt.Errorf("the disk of the data folder has %d bytes free, too few for a copy of %d bytes that leaves %d bytes free", space.disk.BytesAvailable, space.databaseBytes, LowDiskLimit(space.disk.BytesTotal))
	}
	return nil
}

func syncFile(path string) (int64, error) {
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return 0, fmt.Errorf("open the temporary copy: %w", err)
	}
	defer f.Close()
	if err := f.Sync(); err != nil {
		return 0, fmt.Errorf("flush the temporary copy: %w", err)
	}
	info, err := f.Stat()
	if err != nil {
		return 0, fmt.Errorf("stat the temporary copy: %w", err)
	}
	return info.Size(), nil
}

func syncDir(dir string) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	d, err := os.Open(dir)
	if err != nil {
		return fmt.Errorf("open the data folder: %w", err)
	}
	defer d.Close()
	if err := d.Sync(); err != nil {
		return fmt.Errorf("flush the data folder: %w", err)
	}
	return nil
}

func removeTempCopy(path string) {
	for _, suffix := range tempCopySidecars {
		if err := os.Remove(path + suffix); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Warn().Err(err).Str("path", path+suffix).Msg("Could not delete the temporary copy of the database")
		}
	}
}

func listCopies(dir string) ([]copyFile, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var copies []copyFile
	for _, entry := range entries {
		if !entry.Type().IsRegular() {
			continue
		}
		if c, ok := parseCopyName(entry.Name()); ok {
			copies = append(copies, c)
		}
	}
	return copies, nil
}

func removeOtherCopies(dir, written string) {
	copies, err := listCopies(dir)
	if err != nil {
		log.Warn().Err(err).Str("dir", dir).Msg("Could not list the copies of the database to delete older ones")
		return
	}
	stable := newestStableCopy(copies)
	for _, c := range copies {
		if c.name == written || c.name == stable {
			continue
		}
		path := filepath.Join(dir, c.name)
		if err := os.Remove(path); err != nil {
			log.Warn().Err(err).Str("path", path).Msg("Could not delete an older copy of the database")
			continue
		}
		log.Info().Str("path", path).Msg("Deleted an older copy of the database")
	}
}

func removeStaleTempCopies(dir string, now time.Time) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		log.Warn().Err(err).Str("dir", dir).Msg("Could not list the data folder for temporary copies of the database")
		return
	}
	for _, entry := range entries {
		if !strings.HasPrefix(entry.Name(), tempCopyPrefix) || !entry.Type().IsRegular() {
			continue
		}
		info, err := entry.Info()
		if err != nil || now.Sub(info.ModTime()) < staleTempCopyAge {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Warn().Err(err).Str("path", path).Msg("Could not delete a temporary copy of the database")
		}
	}
}
