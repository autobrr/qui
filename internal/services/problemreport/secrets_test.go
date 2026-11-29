// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package problemreport

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/domain"
	"github.com/autobrr/qui/internal/models"
)

const plainConfigKeysFile = "testdata/plain_config_keys.txt"

func TestEveryConfigKeyIsMarked(t *testing.T) {
	raw, err := os.ReadFile(plainConfigKeysFile)
	require.NoError(t, err)
	marked := map[string]string{}
	for line := range strings.Lines(string(raw)) {
		if line = strings.TrimSpace(line); line != "" {
			marked[line] = "internal/services/problemreport/" + plainConfigKeysFile
		}
	}
	for key := range secretConfigKeys {
		_, twice := marked[key]
		require.False(t, twice, "%s is marked as a secret and as not a secret", key)
		marked[key] = "secretConfigKeys in internal/services/problemreport/config_secrets.go"
	}

	keys := map[string]bool{}
	for field := range reflect.TypeFor[domain.Config]().Fields() {
		if key := configKey(field); key != "" && key != "-" {
			keys[key] = true
			_, ok := marked[key]
			assert.True(t, ok, "config key %s is not marked: add it to secretConfigKeys in internal/services/problemreport/config_secrets.go when it can hold "+
				"a password, a key, a token, an address or a user name, otherwise to internal/services/problemreport/%s", key, plainConfigKeysFile)
		}
	}
	require.Greater(t, len(keys), 40)
	for key, where := range marked {
		assert.True(t, keys[key], "%s in %s is not a key of the qui config: delete it there", key, where)
	}
}

func TestConfigSecretsTakeThePasswordButNotTheUserFromTheDSN(t *testing.T) {
	for _, dsn := range []string{
		"postgres://postgres:dsn-password-123@db.example.invalid:5432/qui?sslmode=disable",
		"host=db.example.invalid user=postgres password=dsn-password-123 dbname=qui sslmode=disable",
	} {
		t.Run(dsn, func(t *testing.T) {
			secrets := configSecrets(&domain.Config{DatabaseDSN: dsn})
			assert.Contains(t, secrets.Values, "dsn-password-123")
			assert.NotContains(t, secrets.Values, "postgres")
			assert.Contains(t, secrets.Addresses, "db.example.invalid")
		})
	}
}

func TestSecretCheckFindsAStoredKeyBehindAnotherHexString(t *testing.T) {
	stored := strings.Repeat("ab", 32)
	sum := sha256.Sum256([]byte(stored))
	c := newCleaner(Secrets{KeyHashes: map[string]struct{}{hex.EncodeToString(sum[:]): {}}})

	assert.False(t, c.textHoldsSecret(strings.Repeat("cd", 32)))
	assert.True(t, c.textHoldsSecret(strings.Repeat("cd", 32)+" "+stored))
	for text, cleaned := range map[string]string{
		"_" + stored + "_":    "_REDACTED_",
		"key" + stored:        "keyREDACTED",
		"0" + stored + stored: "0REDACTEDREDACTED",
	} {
		assert.True(t, c.textHoldsSecret(text), text)
		assert.Equal(t, cleaned, c.clean(text))
		assert.False(t, c.textHoldsSecret(cleaned), cleaned)
	}
}

func TestConfigSecretsTakeEveryHostFromTheDSN(t *testing.T) {
	secrets := configSecrets(&domain.Config{DatabaseDSN: "host=db1.example.invalid,db2.example.invalid user=qui password=dsn-password-123 dbname=qui"})
	assert.Contains(t, secrets.Addresses, "db1.example.invalid")
	assert.Contains(t, secrets.Addresses, "db2.example.invalid")
}

type fixedStoredSecrets models.StoredSecrets

func (f fixedStoredSecrets) Read(context.Context) (models.StoredSecrets, error) {
	return models.StoredSecrets(f), nil
}

func TestReportSecretsRemoveAShortNotificationPassword(t *testing.T) {
	stored := fixedStoredSecrets{NotificationURLs: []string{"gotify://alert:hunt2@gotify.example.invalid/AbCdEf123456"}}
	secrets, err := StoreSecrets{Stored: stored}.ReportSecrets(t.Context())
	require.NoError(t, err)

	c := newCleaner(secrets)
	assert.Equal(t, "the password REDACTED failed, hunter2 stays", c.clean("the password hunt2 failed, hunter2 stays"))
}
