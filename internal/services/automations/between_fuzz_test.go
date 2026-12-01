// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/models"
)

func FuzzBetweenAndItsReverseCoverAClockField(f *testing.F) {
	at := func(hour, minute int, month time.Month, day int) uint32 {
		return uint32(time.Date(2025, month, day, hour, minute, 0, 0, time.Local).Unix())
	}
	f.Add(uint8(0), uint8(20), uint8(6), at(12, 30, time.August, 15))
	f.Add(uint8(0), uint8(6), uint8(20), at(23, 0, time.August, 15))
	f.Add(uint8(1), uint8(50), uint8(10), at(14, 30, time.August, 15))
	f.Add(uint8(2), uint8(5), uint8(1), at(14, 30, time.August, 13))
	f.Add(uint8(3), uint8(11), uint8(2), at(14, 30, time.June, 15))
	f.Add(uint8(3), uint8(2), uint8(11), at(14, 30, time.December, 15))
	f.Fuzz(func(t *testing.T, fieldIndex, a, b uint8, unix uint32) {
		clocks := []struct {
			field    models.ConditionField
			min, max uint8
		}{
			{models.FieldSystemHour, 0, 23},
			{models.FieldSystemMinute, 0, 59},
			{models.FieldSystemDayOfWeek, 0, 6},
			{models.FieldSystemMonth, 1, 12},
		}
		clock := clocks[int(fieldIndex)%len(clocks)]
		span := clock.max - clock.min + 1
		low, high := float64(clock.min+a%span), float64(clock.min+b%span)
		if low == high {
			t.Skip()
		}
		ctx := &EvalContext{NowUnix: int64(unix) + 1}
		matches := func(minValue, maxValue float64) bool {
			cond := &RuleCondition{Field: clock.field, Operator: OperatorBetween, MinValue: &minValue, MaxValue: &maxValue}
			return EvaluateConditionWithContext(cond, qbt.Torrent{}, ctx, 0)
		}
		if !matches(low, high) && !matches(high, low) {
			t.Fatalf("%s at %s matches neither BETWEEN %v and %v nor its reverse", clock.field, time.Unix(ctx.NowUnix, 0), low, high)
		}
	})
}
