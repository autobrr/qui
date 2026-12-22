// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/services/transfer"
)

const (
	crashEnv = "QUI_TRANSFER_CRASH"
	crashed  = 3
)

type crash struct {
	DB          string
	Request     transfer.Request
	Export      *transfer.ExportRequest
	At          string
	Unconfirmed bool
	Damage      map[string]int64
	InTheWay    string
	Cancel      bool
	FailSave    string
	Resume      bool
}

type crashChild struct {
	process chan *os.Process
	exited  chan struct{}
}

func newCrashChild() *crashChild {
	return &crashChild{process: make(chan *os.Process, 1), exited: make(chan struct{})}
}

func (c *crashChild) kill(t *testing.T) {
	require.NoError(t, (<-c.process).Kill())
	<-c.exited
}

func runCrashChild(t *testing.T, plan crash, child *crashChild, killed bool) {
	t.Helper()
	env, err := json.Marshal(plan)
	require.NoError(t, err)
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestTransferCrashChild$", "-test.count=1", "-test.timeout=60s")
	cmd.Env = append(os.Environ(), crashEnv+"="+string(env))
	var output strings.Builder
	cmd.Stdout, cmd.Stderr = &output, &output
	require.NoError(t, cmd.Start())
	child.process <- cmd.Process
	err = cmd.Wait()
	close(child.exited)

	exit, ok := errors.AsType[*exec.ExitError](err)
	require.True(t, ok, "qui never reached the crash point:\n%s", output.String())
	if killed {
		require.Empty(t, child.process, "the parent kills qui:\n%s", output.String())
		return
	}
	require.Equal(t, crashed, exit.ExitCode(), output.String())
}

func TestTransferCrashChild(t *testing.T) {
	env := os.Getenv(crashEnv)
	if env == "" {
		t.Skip("runs only as the child of TestTransferResumesAfterACrash")
	}
	var plan crash
	require.NoError(t, json.Unmarshal([]byte(env), &plan))
	db := openDB(t, plan.DB)
	d := &disk{Backend: local.NewBackend(), unconfirmed: plan.Unconfirmed, damage: plan.Damage}
	deps, _, _, _ := wire(t, db, d, func() time.Time { return clock })
	at := crashAt{Querier: db, fail: plan.FailSave}
	switch kind, value, _ := strings.Cut(plan.At, ":"); kind {
	case "before":
		at.before = value
	case "after":
		at.after = value
	case "write":
		n, err := strconv.Atoi(value)
		require.NoError(t, err)
		writes := 0
		d.onWrite = func(string) {
			if writes++; writes == n {
				os.Exit(crashed)
			}
		}
	}
	if plan.InTheWay != "" {
		put := sync.OnceFunc(func() { require.NoError(t, os.WriteFile(plan.InTheWay, []byte("theirs"), 0o600)) })
		d.onWrite = func(string) { put() }
	}
	store, err := transfer.NewStore(t.Context(), at)
	require.NoError(t, err)
	deps.Store = store
	exportPolls(&deps.Config)

	svc := transfer.NewService(t.Context(), deps)
	t.Cleanup(func() { closeService(t, svc) })
	ids := make(chan int64, 1)
	if plan.Cancel {
		cancel := sync.OnceFunc(func() {
			require.NoError(t, svc.Cancel(t.Context(), <-ids))
			if plan.At == "cancel answered" {
				os.Exit(crashed)
			}
		})
		d.onWrite = func(string) { cancel() }
	}
	switch {
	case plan.Export != nil:
		_, _, err = svc.Export(t.Context(), *plan.Export)
	case !plan.Resume:
		var id int64
		id, err = svc.Start(t.Context(), plan.Request)
		ids <- id
	}
	require.NoError(t, err)
	svc.Wait()
}

type crashAt struct {
	dbinterface.Querier
	before, after, fail string
}

func (c crashAt) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	last := lastStep(query, args)
	if last != "" && last == c.before {
		os.Exit(crashed)
	}
	if last != "" && last == c.fail {
		return nil, errors.New("the database is locked")
	}
	res, err := c.Querier.ExecContext(ctx, query, args...)
	if last != "" && last == c.after {
		os.Exit(crashed)
	}
	return res, err
}

func lastStep(query string, args []any) string {
	if !strings.Contains(query, "steps_json") || len(args) < 2 {
		return ""
	}
	text, ok := args[1].(string)
	if !ok {
		return ""
	}
	var steps []transfer.Step
	if err := json.Unmarshal([]byte(text), &steps); err != nil || len(steps) == 0 {
		return ""
	}
	return steps[len(steps)-1].Name
}
