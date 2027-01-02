// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/dbinterface"
)

func TestConnectionsStayWithinMaxOpenConnsPostgresIntegration(t *testing.T) {
	t.Parallel()

	const (
		maxOpenConns = 8
		maxIdleConns = 4
	)

	ctx, testDSN := openPostgresTestSchema(t)
	appName := fmt.Sprintf("qui_pool_test_%d", testSchemaSeq.Add(1))
	db, _, err := Open(OpenOptions{
		Engine:       string(DialectPostgres),
		PostgresDSN:  dsnWithParam(t, testDSN, "application_name", appName),
		MaxOpenConns: maxOpenConns,
		MaxIdleConns: maxIdleConns,
		Migrations:   EmbeddedMigrations(),
	})
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, db.Close())
	})

	pools := map[*sql.DB]struct{}{db.writerConn: {}, db.readerPool: {}}
	openLimit := 0
	for pool := range pools {
		openLimit += pool.Stats().MaxOpenConnections
	}
	require.Equal(t, maxOpenConns, openLimit)

	held := make([]dbinterface.TxQuerier, 0, maxOpenConns)
	for i := range maxOpenConns {
		tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: i%2 == 0})
		require.NoError(t, err)
		held = append(held, tx)
	}

	for _, readOnly := range []bool{false, true} {
		waitCtx, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
		_, err := db.BeginTx(waitCtx, &sql.TxOptions{ReadOnly: readOnly})
		cancel()
		require.ErrorIs(t, err, context.DeadlineExceeded, "read only %v", readOnly)
	}

	var serverConns int
	require.NoError(t, held[0].QueryRowContext(ctx,
		"SELECT COUNT(*) FROM pg_stat_activity WHERE application_name = ?", appName,
	).Scan(&serverConns))
	require.Equal(t, maxOpenConns, serverConns)

	for _, tx := range held {
		require.NoError(t, tx.Rollback())
	}

	idle := 0
	for pool := range pools {
		idle += pool.Stats().Idle
	}
	require.Equal(t, maxIdleConns, idle)
}
