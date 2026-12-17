// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package database

import (
	"database/sql"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestSplitPostgresConnsKeepsTotal(t *testing.T) {
	t.Parallel()

	for total := 2; total <= 200; total++ {
		writer, reader := splitPostgresConns(total)
		require.Equal(t, total, writer+reader, "total %d", total)
		require.Positive(t, writer, "total %d", total)
		require.Positive(t, reader, "total %d", total)
		require.LessOrEqual(t, writer, reader, "total %d", total)
	}

	writer, reader := splitPostgresConns(25)
	require.Equal(t, []int{6, 19}, []int{writer, reader})

	writer, reader = splitPostgresConns(1)
	require.Equal(t, []int{1, 1}, []int{writer, reader})
}

func TestPoolLimitsStayWithinMaxOpenConnsPostgresIntegration(t *testing.T) {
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

	pools := []*sql.DB{db.writerConn, db.readerPool}
	openLimit := 0
	for _, pool := range pools {
		openLimit += pool.Stats().MaxOpenConnections
	}
	require.Equal(t, maxOpenConns, openLimit)

	var held []*sql.Conn
	for _, pool := range pools {
		for range pool.Stats().MaxOpenConnections {
			conn, err := pool.Conn(ctx)
			require.NoError(t, err)
			held = append(held, conn)
		}
	}

	var serverConns int
	require.NoError(t, held[0].QueryRowContext(ctx,
		"SELECT COUNT(*) FROM pg_stat_activity WHERE application_name = $1", appName,
	).Scan(&serverConns))
	require.Equal(t, maxOpenConns, serverConns)

	for _, conn := range held {
		require.NoError(t, conn.Close())
	}

	idle := 0
	for _, pool := range pools {
		idle += pool.Stats().Idle
	}
	require.Equal(t, maxIdleConns, idle)
}
