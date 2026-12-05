// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

const plainColumnsFile = "testdata/plain_columns.txt"

func TestEveryColumnIsMarkedSQLite(t *testing.T) {
	checkEveryColumnIsMarked(t, testdb.NewMigratedSQLite(t, "secret-columns"),
		`SELECT m.name, p.name FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'`)
}

func TestEveryColumnIsMarkedPostgresIntegration(t *testing.T) {
	checkEveryColumnIsMarked(t, testdb.NewMigratedPostgres(t, "secret-columns"),
		`SELECT c.table_name, c.column_name FROM information_schema.columns c JOIN information_schema.tables t
			ON t.table_schema = c.table_schema AND t.table_name = c.table_name
		WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE'`)
}

func checkEveryColumnIsMarked(t *testing.T, db *database.DB, listColumns string) {
	t.Helper()
	rows, err := db.Conn().QueryContext(t.Context(), listColumns)
	require.NoError(t, err)
	defer rows.Close()
	columns := map[string]bool{}
	for rows.Next() {
		var table, column string
		require.NoError(t, rows.Scan(&table, &column))
		columns[table+"."+column] = true
	}
	require.NoError(t, rows.Err())
	require.Greater(t, len(columns), 100)

	raw, err := os.ReadFile(plainColumnsFile)
	require.NoError(t, err)
	marked := map[string]string{}
	for line := range strings.Lines(string(raw)) {
		if line = strings.TrimSpace(line); line != "" {
			marked[line] = "internal/models/" + plainColumnsFile
		}
	}
	for _, secret := range models.SecretColumns {
		name := secret.Table + "." + secret.Column
		_, twice := marked[name]
		require.False(t, twice, "%s is marked as a secret and as not a secret", name)
		marked[name] = "SecretColumns in internal/models/stored_secrets.go"
	}

	for column := range columns {
		_, ok := marked[column]
		assert.True(t, ok, "column %s is not marked: add it to SecretColumns in internal/models/stored_secrets.go when it can hold "+
			"a password, a key, a token, an address or a user name, otherwise to internal/models/%s", column, plainColumnsFile)
	}
	for name, where := range marked {
		assert.True(t, columns[name], "%s in %s is not a column of the migrated database: delete it there", name, where)
	}
}

func TestStoredSecretsSkipAValueThatCannotBeDecrypted(t *testing.T) {
	db := testdb.NewMigratedSQLite(t, "secret-undecryptable")
	key := []byte(strings.Repeat("k", 32))
	arr, err := models.NewArrInstanceStore(db, key)
	require.NoError(t, err)
	_, err = arr.Create(t.Context(), models.ArrInstanceTypeSonarr, "sonarr", "http://sonarr.example.invalid:8989", "readable-api-key", nil, nil, true, 1, 5)
	require.NoError(t, err)
	broken, err := arr.Create(t.Context(), models.ArrInstanceTypeRadarr, "radarr", "http://radarr.example.invalid:7878", "other-api-key", nil, nil, true, 1, 5)
	require.NoError(t, err)
	_, err = db.Conn().ExecContext(t.Context(), `UPDATE arr_instances SET api_key_encrypted = 'qui2:bm90IGEgc2VhbGVkIHZhbHVl' WHERE id = ?`, broken.ID)
	require.NoError(t, err)

	reader, err := models.NewStoredSecretReader(db, key)
	require.NoError(t, err)
	secrets, err := reader.Read(t.Context())
	require.NoError(t, err)
	assert.Contains(t, secrets.Values, "readable-api-key")
	assert.NotContains(t, secrets.Values, "other-api-key")
}
