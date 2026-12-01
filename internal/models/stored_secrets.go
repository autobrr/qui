// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/dbinterface"
)

type SecretStorage int

const (
	StoredAsText SecretStorage = iota
	StoredEncrypted
	StoredAsSSHKey
	StoredInStringPool
)

type SecretMeaning int

const (
	SecretValue SecretMeaning = iota
	SecretAddress
	SecretNotificationURL
	SecretKeyHash
	SecretUserName
)

type SecretColumn struct {
	Table   string
	Column  string
	Storage SecretStorage
	Meaning SecretMeaning
}

var SecretColumns = []SecretColumn{
	{"api_keys", "key_hash", StoredAsText, SecretKeyHash},
	{"client_api_keys", "key_hash", StoredAsText, SecretKeyHash},
	{"arr_instances", "base_url_id", StoredInStringPool, SecretAddress},
	{"arr_instances", "api_key_encrypted", StoredEncrypted, SecretValue},
	{"arr_instances", "basic_username_id", StoredInStringPool, SecretUserName},
	{"arr_instances", "basic_password_encrypted", StoredEncrypted, SecretValue},
	{"cross_seed_settings", "redacted_api_key_encrypted", StoredEncrypted, SecretValue},
	{"cross_seed_settings", "orpheus_api_key_encrypted", StoredEncrypted, SecretValue},
	{"cross_seed_settings", "season_pack_tvdb_api_key_encrypted", StoredEncrypted, SecretValue},
	{"cross_seed_settings", "season_pack_tvdb_pin_encrypted", StoredEncrypted, SecretValue},
	{"instances", "host_id", StoredInStringPool, SecretAddress},
	{"instances", "username_id", StoredInStringPool, SecretUserName},
	{"instances", "password_encrypted", StoredEncrypted, SecretValue},
	{"instances", "basic_username_id", StoredInStringPool, SecretUserName},
	{"instances", "basic_password_encrypted", StoredEncrypted, SecretValue},
	{"instances", "api_key_encrypted", StoredEncrypted, SecretValue},
	{"instances", "ssh_host", StoredAsText, SecretAddress},
	{"instances", "ssh_username", StoredAsText, SecretUserName},
	{"instances", "ssh_key_encrypted", StoredAsSSHKey, SecretValue},
	{"instances", "public_peer_address", StoredAsText, SecretAddress},
	{"licenses", "license_key", StoredAsText, SecretValue},
	{"licenses", "username", StoredAsText, SecretUserName},
	{"licenses", "dodo_instance_id", StoredAsText, SecretValue},
	{"notification_targets", "url", StoredAsText, SecretNotificationURL},
	{"problem_report_install", "install_key_encrypted", StoredEncrypted, SecretValue},
	{"problem_report_install", "sign_in_token_encrypted", StoredEncrypted, SecretValue},
	{"sessions", "token", StoredAsText, SecretValue},
	{"share_settings", "tracker_url", StoredAsText, SecretAddress},
	{"share_tracker_settings", "public_address", StoredAsText, SecretAddress},
	{"shares", "owner_secret", StoredAsText, SecretValue},
	{"shares", "recipient_secret", StoredAsText, SecretValue},
	{"shares", "holder", StoredAsText, SecretAddress},
	{"torznab_indexers", "base_url_id", StoredInStringPool, SecretAddress},
	{"torznab_indexers", "api_key_encrypted", StoredEncrypted, SecretValue},
	{"torznab_indexers", "basic_username_id", StoredInStringPool, SecretUserName},
	{"torznab_indexers", "basic_password_encrypted", StoredEncrypted, SecretValue},
	{"user", "username", StoredAsText, SecretUserName},
	{"user", "password_hash", StoredAsText, SecretValue},
}

type StoredSecrets struct {
	Values           []string
	UserNames        []string
	Addresses        []string
	NotificationURLs []string
	KeyHashes        []string
}

type StoredSecretReader struct {
	db     dbinterface.Querier
	cipher *CredentialCipher
}

func NewStoredSecretReader(db dbinterface.Querier, encryptionKey []byte, opts ...CredentialCipherOption) (*StoredSecretReader, error) {
	credentialCipher, err := NewCredentialCipher(encryptionKey, opts...)
	if err != nil {
		return nil, err
	}
	return &StoredSecretReader{db: db, cipher: credentialCipher}, nil
}

func (r *StoredSecretReader) Read(ctx context.Context) (StoredSecrets, error) {
	var secrets StoredSecrets
	for _, column := range SecretColumns {
		values, err := r.read(ctx, column)
		if err != nil {
			return StoredSecrets{}, fmt.Errorf("read %s.%s: %w", column.Table, column.Column, err)
		}
		switch column.Meaning {
		case SecretValue:
			secrets.Values = append(secrets.Values, values...)
		case SecretAddress:
			secrets.Addresses = append(secrets.Addresses, values...)
		case SecretNotificationURL:
			secrets.NotificationURLs = append(secrets.NotificationURLs, values...)
		case SecretKeyHash:
			secrets.KeyHashes = append(secrets.KeyHashes, values...)
		case SecretUserName:
			secrets.UserNames = append(secrets.UserNames, values...)
		}
	}
	return secrets, nil
}

func (r *StoredSecretReader) read(ctx context.Context, column SecretColumn) ([]string, error) {
	table, name := quoteIdentifier(column.Table), column.Column
	var query string
	var aad func(id int) []byte
	switch column.Storage {
	case StoredAsText, StoredEncrypted:
		query = fmt.Sprintf(`SELECT 0, %s FROM %s WHERE %s IS NOT NULL`, name, table, name)
		if column.Storage == StoredEncrypted {
			aad = func(int) []byte { return nil }
		}
	case StoredAsSSHKey:
		query = fmt.Sprintf(`SELECT id, %s FROM %s WHERE %s IS NOT NULL`, name, table, name)
		aad = sshKeyAAD
	case StoredInStringPool:
		query = fmt.Sprintf(`SELECT 0, p.value FROM %s t JOIN string_pool p ON p.id = t.%s`, table, name)
	}
	rows, err := r.db.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var values []string
	for rows.Next() {
		var id int
		var value sql.NullString
		if err := rows.Scan(&id, &value); err != nil {
			return nil, err
		}
		if strings.TrimSpace(value.String) == "" {
			continue
		}
		if aad != nil {
			plain, err := r.cipher.Decrypt(value.String, aad(id))
			if err != nil {
				log.Warn().Str("table", column.Table).Str("column", column.Column).Msg("problem reports cannot remove a stored secret that qui cannot decrypt")
				continue
			}
			value.String = plain
		}
		values = append(values, value.String)
	}
	return values, rows.Err()
}

func quoteIdentifier(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}
