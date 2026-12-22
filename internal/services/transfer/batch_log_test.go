// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"encoding/json/v2"
	"fmt"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/testutil/logbudget"
)

type batchLine struct {
	Message       string   `json:"message"`
	Torrents      int      `json:"torrents"`
	Hashes        []string `json:"hashes"`
	Skipped       int      `json:"skipped"`
	SkippedHashes []string `json:"skippedHashes"`
}

func TestAStoppedBatchLogsACountAndTenHashes(t *testing.T) {
	r := newRigOn(t, onDisk, onDisk)
	unknown := make([]string, 12)
	for i := range unknown {
		unknown[i] = fmt.Sprintf("%040x", i+1)
	}
	items := r.seedItems(500)
	var once sync.Once
	stopped := make(chan error, 1)
	r.dst.SetOnAdd(func(string) {
		once.Do(func() { stopped <- r.stopRunning() })
	})
	lines := map[string]batchLine{}
	var b transfer.Batch

	logbudget.CountWhere(t, func(text string) bool {
		var line batchLine
		if json.Unmarshal([]byte(text), &line) == nil && strings.HasPrefix(line.Message, "transfer: ") {
			lines[line.Message] = line
		}
		return false
	}, func() { b = r.runBatch(r.batch(append(unknown, items...)...)) })

	require.NoError(t, <-stopped)
	require.True(t, b.Stopped)
	left := lines["transfer: the Transfer batch ended before it planned these torrents"]
	planned := b.Planned - len(unknown)
	require.Greater(t, 500-planned, 10)
	require.Equal(t, 500-planned, left.Torrents)
	require.Equal(t, items[planned:planned+10], left.Hashes)
	ended := lines["transfer: a Transfer batch ended"]
	require.Equal(t, 12, ended.Skipped)
	require.Equal(t, unknown[:10], ended.SkippedHashes)
}
