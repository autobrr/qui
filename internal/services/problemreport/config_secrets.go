// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package problemreport

import (
	"reflect"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/autobrr/qui/internal/domain"
)

type configSecret int

const (
	configValue configSecret = iota
	configAddress
	configDSN
	configUserList
)

var secretConfigKeys = map[string]configSecret{
	"sessionSecret":         configValue,
	"databaseDsn":           configDSN,
	"databaseHost":          configAddress,
	"databasePassword":      configValue,
	"metricsBasicAuthUsers": configUserList,
	"oidcIssuer":            configAddress,
	"oidcClientId":          configValue,
	"oidcClientSecret":      configValue,
	"oidcRedirectUrl":       configAddress,
	"oidcAllowedSubject":    configValue,
	"oidcAllowedEmail":      configValue,
	"corsAllowedOrigins":    configAddress,
	"allowedHosts":          configAddress,
}

type configValues struct {
	Values    []string
	UserNames []string
	Addresses []string
}

func configSecrets(cfg *domain.Config) configValues {
	var secrets configValues
	value := reflect.ValueOf(cfg).Elem()
	for i := range value.NumField() {
		mark, secret := secretConfigKeys[configKey(value.Type().Field(i))]
		if !secret {
			continue
		}
		var values []string
		switch v := value.Field(i).Interface().(type) {
		case string:
			values = []string{v}
		case []string:
			values = v
		}
		for _, raw := range values {
			switch mark {
			case configValue:
				secrets.Values = append(secrets.Values, raw)
			case configAddress:
				secrets.Addresses = append(secrets.Addresses, raw)
			case configDSN:
				secrets.Values = append(secrets.Values, raw)
				if strings.TrimSpace(raw) == "" {
					continue
				}
				if parsed, err := pgconn.ParseConfig(raw); err == nil {
					secrets.Values = append(secrets.Values, parsed.Password)
					secrets.Addresses = append(secrets.Addresses, parsed.Host)
					for _, fallback := range parsed.Fallbacks {
						secrets.Addresses = append(secrets.Addresses, fallback.Host)
					}
				}
			case configUserList:
				secrets.Values = append(secrets.Values, raw)
				for entry := range strings.SplitSeq(raw, ",") {
					user, hash, _ := strings.Cut(entry, ":")
					secrets.Values = append(secrets.Values, entry, hash)
					secrets.UserNames = append(secrets.UserNames, user)
				}
			}
		}
	}
	return secrets
}

func configKey(field reflect.StructField) string {
	key, _, _ := strings.Cut(field.Tag.Get("toml"), ",")
	return key
}
