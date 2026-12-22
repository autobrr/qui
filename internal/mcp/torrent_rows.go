// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"reflect"
	"slices"
	"strings"
	"sync"
)

type torrentRow struct {
	Hash             *string  `json:"hash,omitempty"`
	Name             *string  `json:"name,omitempty"`
	State            *string  `json:"state,omitempty"`
	Progress         *float64 `json:"progress,omitempty"`
	Size             *int64   `json:"size,omitempty"`
	TotalSize        *int64   `json:"total_size,omitempty"`
	AmountLeft       *int64   `json:"amount_left,omitempty"`
	Category         *string  `json:"category,omitempty"`
	Tags             *string  `json:"tags,omitempty"`
	Tracker          *string  `json:"tracker,omitempty"`
	TrackerHealth    *string  `json:"tracker_health,omitempty"`
	Ratio            *float64 `json:"ratio,omitempty"`
	AddedOn          *int64   `json:"added_on,omitempty"`
	CompletionOn     *int64   `json:"completion_on,omitempty"`
	LastActivity     *int64   `json:"last_activity,omitempty"`
	SeenComplete     *int64   `json:"seen_complete,omitempty"`
	SeedingTime      *int64   `json:"seeding_time,omitempty"`
	TimeActive       *int64   `json:"time_active,omitempty"`
	Eta              *int64   `json:"eta,omitempty"`
	DlSpeed          *int64   `json:"dlspeed,omitempty"`
	UpSpeed          *int64   `json:"upspeed,omitempty"`
	NumSeeds         *int64   `json:"num_seeds,omitempty"`
	NumLeechs        *int64   `json:"num_leechs,omitempty"`
	NumComplete      *int64   `json:"num_complete,omitempty"`
	NumIncomplete    *int64   `json:"num_incomplete,omitempty"`
	Downloaded       *int64   `json:"downloaded,omitempty"`
	Uploaded         *int64   `json:"uploaded,omitempty"`
	Availability     *float64 `json:"availability,omitempty"`
	SavePath         *string  `json:"save_path,omitempty"`
	ContentPath      *string  `json:"content_path,omitempty"`
	Private          *bool    `json:"private,omitempty"`
	Priority         *int64   `json:"priority,omitempty"`
	ForceStart       *bool    `json:"force_start,omitempty"`
	RatioLimit       *float64 `json:"ratio_limit,omitempty" jsonschema:"-2 uses the global limit, -1 means no limit"`
	SeedingTimeLimit *int64   `json:"seeding_time_limit,omitempty" jsonschema:"in seconds; -2 uses the global limit, -1 means no limit"`
	DlLimit          *int64   `json:"dl_limit,omitempty"`
	UpLimit          *int64   `json:"up_limit,omitempty"`
}

type rowField string

type sortField string

var defaultRowFields = []rowField{"hash", "name", "state", "progress", "size", "category", "tags", "ratio", "added_on"}

var unsortedRowFields = []rowField{"tracker_health", "hash"}

var rowFields = sync.OnceValue(func() []rowField {
	typ := reflect.TypeFor[torrentRow]()
	fields := make([]rowField, typ.NumField())
	for i := range typ.NumField() {
		name, _, _ := strings.Cut(typ.Field(i).Tag.Get("json"), ",")
		fields[i] = rowField(name)
	}
	return fields
})

func sortFields() []rowField {
	return slices.DeleteFunc(slices.Clone(rowFields()), func(field rowField) bool {
		return slices.Contains(unsortedRowFields, field)
	})
}

func enumOf[T ~string](values []T) []any {
	enum := make([]any, len(values))
	for i, value := range values {
		enum[i] = string(value)
	}
	return enum
}

func (r *torrentRow) seedingLimitInSeconds() {
	if r.SeedingTimeLimit != nil && *r.SeedingTimeLimit > 0 {
		*r.SeedingTimeLimit *= 60
	}
}

func answerRows(rows []torrentRow, fields []rowField) {
	keep := make([]bool, len(rowFields()))
	for i, field := range rowFields() {
		keep[i] = field == "hash" || slices.Contains(fields, field)
	}
	for i := range rows {
		rows[i].seedingLimitInSeconds()
		row := reflect.ValueOf(&rows[i]).Elem()
		for field, kept := range keep {
			if !kept {
				row.Field(field).SetZero()
			}
		}
	}
}
