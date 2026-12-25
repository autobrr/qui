// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package systemnotice

import (
	"cmp"
	"context"
	"errors"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/autobrr/qui/internal/services/notifications"
)

type Kind string

const (
	RecordingStopped           Kind = "recording_stopped"
	ShrinkFailed               Kind = "shrink_failed"
	PreMigrationCopyFailed     Kind = "pre_migration_copy_failed"
	RedactedKeyRejected        Kind = "redacted_key_rejected"
	OrpheusKeyRejected         Kind = "orpheus_key_rejected"
	LowDisk                    Kind = "low_disk"
	LibraryScanScheduleBlocked Kind = "library_scan_schedule_blocked"
)

type Severity string

const (
	SeverityError   Severity = "error"
	SeverityWarning Severity = "warning"
)

var ErrNotDismissible = errors.New("this notice closes itself when the fault is gone")

type definition struct {
	severity    Severity
	title       string
	dismissible bool
	fixes       map[string]string
}

var definitions = map[Kind]definition{
	RecordingStopped: {
		severity: SeverityError,
		title:    "Recording stopped",
		fixes: map[string]string{
			"": "qui cannot write the transfer history. It tries again at the next write. Make sure that the disk of the qui database has free space and that qui can write the database file.",
		},
	},
	ShrinkFailed: {
		severity:    SeverityWarning,
		title:       "Shrink failed",
		dismissible: true,
		fixes: map[string]string{
			"":          "qui could not make the database file smaller. The database did not change, and qui runs as usual. The qui log has the details.",
			"disk_full": "The disk has too little free space for the shrink, which needs up to two times the size of the database file. Free space on the disk, then try again. The database did not change.",
			"locked":    "Another program held the database file. Stop the other program, for example a backup tool or a database viewer, then try again. The database did not change.",
		},
	},
	PreMigrationCopyFailed: {
		severity:    SeverityWarning,
		title:       "Database copy failed",
		dismissible: true,
		fixes: map[string]string{
			"": "qui could not save a copy of the database for this update, so there is no way back to the previous version. qui runs as usual. Make sure that the data folder has free space and that qui can write to it, so that qui can save a copy before the next update.",
		},
	},
	LowDisk: {
		severity:    SeverityWarning,
		title:       "Low disk",
		dismissible: true,
		fixes: map[string]string{
			"": "The disk of the qui database has little free space. When the disk is full, each write of qui fails. Free space on the disk, lower \"Keep daily detail for\", or delete older history in the Statistics settings.",
		},
	},
	LibraryScanScheduleBlocked: {
		severity: SeverityError,
		title:    "Library Scan schedule cannot run",
		fixes: map[string]string{
			"":                        "qui cannot start the scheduled Library Scan run. qui tries again every hour.",
			"torznab_pick_no_indexer": "The Library Scan settings pick only Torznab indexers, and no Torznab indexer is enabled. Enable a Torznab indexer, or pick other sites in the Library Scan settings. qui tries again every hour.",
			"gazelle_pick_no_key":     "The Library Scan settings pick only RED or OPS, and no picked site has an API key. Add the key in the Gazelle (OPS/RED) settings, or pick other sites in the Library Scan settings. qui tries again every hour.",
			"no_indexer":              "No indexer is enabled. Enable a Torznab indexer, or add a RED or OPS key in the Gazelle (OPS/RED) settings. qui tries again every hour.",
			"instance_missing":        "The instance in the saved Library Scan settings does not exist. Pick an instance in the Library Scan settings, then save. qui tries again every hour.",
			"instances_disabled":      "Each instance in the saved Library Scan settings is turned off in qui. Turn on an instance, or pick another one in the Library Scan settings. qui tries again every hour.",
			"instances_unavailable":   "qui cannot search any instance in the saved Library Scan settings. Make sure that qBittorrent runs and that qui can connect to it, also for the Cross-seed instance. qui tries again every hour.",
		},
	},
	RedactedKeyRejected: keyRejected("Redacted"),
	OrpheusKeyRejected:  keyRejected("Orpheus"),
}

func keyRejected(site string) definition {
	return definition{
		severity: SeverityError,
		title:    site + " rejected the API key",
		fixes: map[string]string{
			"": site + " rejected the last search. qui asks it again at the next search. If the key is wrong, make an API key with the Torrents permission in your " + site + " profile settings, and paste it in the Gazelle (OPS/RED) settings of qui. If " + site + " banned the IP of qui, a new key does not help: contact the staff of " + site + ".",
		},
	}
}

const notifyTimeout = 10 * time.Second

type Notice struct {
	Kind        Kind      `json:"kind"`
	Severity    Severity  `json:"severity"`
	Dismissible bool      `json:"dismissible"`
	Reason      string    `json:"reason,omitempty"`
	Cause       string    `json:"cause"`
	OpenedAt    time.Time `json:"openedAt"`
}

type PushWhen int

const (
	PushOnOpen PushWhen = iota
	PushAlways
	PushNever
)

type Push struct {
	When      PushWhen
	Otherwise *notifications.Event
}

type Module struct {
	notifier notifications.Notifier

	mu        sync.Mutex
	open      map[Kind]Notice
	openings  uint64
	opened    map[Kind]uint64
	onDismiss map[Kind]func(context.Context) error
}

func New(notifier notifications.Notifier) *Module {
	return &Module{notifier: notifier, open: make(map[Kind]Notice), opened: make(map[Kind]uint64), onDismiss: make(map[Kind]func(context.Context) error)}
}

func (m *Module) Open(kind Kind, cause string) {
	m.OpenWithReason(kind, "", cause)
}

func (m *Module) OpenWithReason(kind Kind, reason, cause string) {
	m.OpenWithPush(kind, reason, cause, Push{})
}

func (m *Module) OpenWithPush(kind Kind, reason, cause string, push Push) {
	notice, opened := m.set(kind, reason, cause)
	if push.When == PushAlways || push.When == PushOnOpen && opened {
		m.send(notice, push.Otherwise)
	}
}

func (m *Module) set(kind Kind, reason, cause string) (notice Notice, opened bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	notice, isOpen := m.open[kind]
	if !isOpen {
		m.openings++
		m.opened[kind] = m.openings
		def := definitions[kind]
		notice = Notice{Kind: kind, Severity: def.severity, Dismissible: def.dismissible, OpenedAt: time.Now().UTC()}
	}
	notice.Reason = reason
	notice.Cause = cause
	m.open[kind] = notice
	return notice, !isOpen
}

func (m *Module) Close(kind Kind) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.open, kind)
}

func (m *Module) Opening(kind Kind) (opening uint64, isOpen bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, isOpen = m.open[kind]
	return m.opened[kind], isOpen
}

func (m *Module) OnDismiss(kind Kind, fn func(context.Context) error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onDismiss[kind] = fn
}

func (m *Module) Dismiss(ctx context.Context, kind Kind) error {
	if !definitions[kind].dismissible {
		return ErrNotDismissible
	}
	m.mu.Lock()
	fn := m.onDismiss[kind]
	m.mu.Unlock()
	if fn != nil {
		return fn(ctx)
	}
	m.Close(kind)
	return nil
}

func (m *Module) List() []Notice {
	m.mu.Lock()
	defer m.mu.Unlock()
	notices := slices.SortedFunc(maps.Values(m.open), func(a, b Notice) int {
		return cmp.Or(a.OpenedAt.Compare(b.OpenedAt), strings.Compare(string(a.Kind), string(b.Kind)))
	})
	if notices == nil {
		return []Notice{}
	}
	return notices
}

func (m *Module) send(notice Notice, otherwise *notifications.Event) {
	if m.notifier == nil {
		return
	}
	def := definitions[notice.Kind]
	ctx, cancel := context.WithTimeout(context.Background(), notifyTimeout)
	defer cancel()
	m.notifier.Notify(ctx, notifications.Event{
		Type:         notifications.EventSystemNotice,
		Title:        def.title,
		Message:      def.fix(notice.Reason) + "\nCause: " + notice.Cause,
		ErrorMessage: notice.Cause,
		Otherwise:    otherwise,
	})
}

func (d definition) fix(reason string) string {
	if fix, ok := d.fixes[reason]; ok {
		return fix
	}
	return d.fixes[""]
}
