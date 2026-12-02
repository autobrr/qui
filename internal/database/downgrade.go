// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"

	"github.com/Masterminds/semver/v3"
	"github.com/rs/zerolog/log"
)

const rollbackDocsURL = "https://getqui.com/docs/getting-started/installation#roll-back-an-update"

func (db *DB) refuseNewerDatabase(applied map[string]struct{}, files []string, record versionRecord, running string, engineRenames []migrationFilenameRename) error {
	unknown := unknownMigrations(applied, files, sharedMigrationFilenameRenames, engineRenames)
	if len(unknown) == 0 {
		return nil
	}
	recorded, current, newer := newerBuild(record, running)
	if !newer {
		log.Warn().Strs("migrations", unknown).Msg("The database holds migrations that this qui does not know, for example from a test build of a change that was reverted. qui starts anyway")
		return nil
	}
	return fmt.Errorf("qui v%s migrated this database, and this qui v%s does not know its migrations %s. %s, or start qui v%s or newer again",
		recorded, current, strings.Join(unknown, ", "), db.restoreHint(current), recorded)
}

func unknownMigrations(applied map[string]struct{}, files []string, renameSets ...[]migrationFilenameRename) []string {
	unknown := maps.Clone(applied)
	for _, file := range files {
		delete(unknown, file)
	}
	for _, renames := range renameSets {
		for _, r := range renames {
			delete(unknown, r.from)
		}
	}
	return slices.Sorted(maps.Keys(unknown))
}

func newerBuild(record versionRecord, running string) (recorded, current *semver.Version, newer bool) {
	if !record.found {
		return nil, nil, false
	}
	recorded, err := semver.NewVersion(record.lastOpened)
	if err != nil {
		return nil, nil, false
	}
	current, err = semver.NewVersion(strings.TrimSpace(running))
	if err != nil {
		return nil, nil, false
	}
	return recorded, current, recorded.GreaterThan(current)
}

func (db *DB) restoreHint(running *semver.Version) string {
	if db.dialect == DialectPostgres {
		return "To run this version, restore the pg_dump backup that you took before the update"
	}
	dir := filepath.Dir(db.sqlitePath)
	name := restorableCopy(dir, running)
	if name == "" {
		return "qui keeps no copy of the database that this version can open"
	}
	return fmt.Sprintf("To run this version, restore the copy %s by the steps at %s", filepath.Join(dir, name), rollbackDocsURL)
}

func restorableCopy(dir string, running *semver.Version) string {
	copies, err := listCopies(dir)
	if err != nil {
		log.Warn().Err(err).Str("dir", dir).Msg("Could not list the copies of the database")
		return ""
	}
	var versioned, dated *copyFile
	for i := range copies {
		c := &copies[i]
		switch {
		case c.version != nil:
			if !c.version.GreaterThan(running) && (versioned == nil || c.version.GreaterThan(versioned.version)) {
				versioned = c
			}
		case c.stable:
			if dated == nil || c.date.After(dated.date) {
				dated = c
			}
		}
	}
	switch {
	case versioned != nil:
		return versioned.name
	case dated != nil:
		return dated.name
	}
	return ""
}
