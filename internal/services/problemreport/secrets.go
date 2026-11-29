// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package problemreport

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"github.com/autobrr/qui/internal/domain"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/pkg/redact"
)

type Secrets struct {
	Values    []string
	KeyHashes map[string]struct{}
}

type StoredSecretReader interface {
	Read(ctx context.Context) (models.StoredSecrets, error)
}

type StoreSecrets struct {
	Stored StoredSecretReader
	Config func() *domain.Config
}

func (s StoreSecrets) ReportSecrets(ctx context.Context) (Secrets, error) {
	secrets := Secrets{KeyHashes: map[string]struct{}{}}
	add := func(values ...string) {
		for _, value := range values {
			if value = strings.TrimSpace(value); value != "" {
				secrets.Values = append(secrets.Values, value)
			}
		}
	}
	if s.Config != nil {
		config := configSecrets(s.Config())
		add(config.Values...)
		for _, address := range config.Addresses {
			add(addressForms(address)...)
		}
	}
	stored, err := s.Stored.Read(ctx)
	if err != nil {
		return Secrets{}, fmt.Errorf("read the stored secrets: %w", err)
	}
	add(stored.Values...)
	for _, address := range stored.Addresses {
		add(addressForms(address)...)
	}
	for _, target := range stored.NotificationURLs {
		add(notificationURLSecrets(target)...)
	}
	for _, hash := range stored.KeyHashes {
		secrets.KeyHashes[hash] = struct{}{}
	}
	return secrets, nil
}

var hostCredentialSchemes = map[string]bool{
	"notifiarr": true, "notifiarrapi": true, "pushover": true, "pushbullet": true, "ifttt": true, "wecom": true,
}

func notificationURLSecrets(raw string) []string {
	secrets := []string{raw}
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return secrets
	}
	if parsed.User != nil {
		password, _ := parsed.User.Password()
		secrets = append(secrets, parsed.User.Username(), password)
	}
	if hostCredentialSchemes[parsed.Scheme] {
		secrets = append(secrets, parsed.Host)
	}
	for segment := range strings.SplitSeq(parsed.Path, "/") {
		if !urlStructureWords[strings.ToLower(segment)] {
			secrets = append(secrets, segment)
		}
	}
	return secrets
}

var urlStructureWords = map[string]bool{
	"webhook": true, "webhooks": true, "message": true, "messages": true, "services": true, "notify": true,
}

func addressForms(host string) []string {
	host = strings.TrimSpace(host)
	if host == "" {
		return nil
	}
	parsed, err := url.Parse(host)
	if err != nil || parsed.Host == "" {
		parsed, err = url.Parse("http://" + host)
		if err != nil {
			return []string{host}
		}
	}
	name := parsed.Hostname()
	identifies := net.ParseIP(name) != nil || strings.Contains(name, ".")
	var forms []string
	if identifies || parsed.Port() != "" {
		forms = append(forms, parsed.Host)
	}
	if identifies {
		forms = append(forms, name)
	}
	bare := parsed.Port() == "" && parsed.User == nil && strings.Trim(parsed.Path, "/") == "" && parsed.RawQuery == ""
	if strings.Contains(host, "://") && (identifies || !bare) {
		forms = append(forms, host, strings.TrimSuffix(host, "/"))
	}
	return forms
}

var apiKeyRegex = regexp.MustCompile(`\b[0-9a-f]{64}\b`)

var licensePathRegex = regexp.MustCompile(`/api/license/[^/?#\s"'<>\\]+`)

var licenseRoutes = map[string]bool{"licensed": true, "licenses": true, "activate": true, "validate": true, "refresh": true}

type cleaner struct {
	values    *strings.Replacer
	keyHashes map[string]struct{}
}

func newCleaner(secrets Secrets) cleaner {
	return cleaner{values: redact.SecretsReplacer(secrets.Values), keyHashes: secrets.KeyHashes}
}

func (c cleaner) clean(text string) string {
	if text == "" {
		return text
	}
	if c.values != nil {
		text = c.values.Replace(text)
	}
	if len(c.keyHashes) > 0 {
		text = apiKeyRegex.ReplaceAllStringFunc(text, func(match string) string {
			if c.isAPIKey(match) {
				return "REDACTED"
			}
			return match
		})
	}
	text = licensePathRegex.ReplaceAllStringFunc(text, func(match string) string {
		if segment := strings.TrimPrefix(match, "/api/license/"); licenseRoutes[segment] {
			return match
		}
		return "/api/license/REDACTED"
	})
	return redact.Text(text)
}

func (c cleaner) cleanValue(value any) any {
	switch v := value.(type) {
	case string:
		return c.clean(v)
	case []any:
		for i := range v {
			v[i] = c.cleanValue(v[i])
		}
		return v
	case map[string]any:
		cleaned := make(map[string]any, len(v))
		for key, item := range v {
			cleaned[c.clean(key)] = c.cleanValue(item)
		}
		return cleaned
	default:
		return value
	}
}

func (c cleaner) partWithSecret(body []byte) (string, error) {
	var parts map[string]json.RawMessage
	if err := json.Unmarshal(body, &parts); err != nil {
		return "", fmt.Errorf("decode the report: %w", err)
	}
	for _, name := range slices.Sorted(maps.Keys(parts)) {
		found, err := c.holdsSecret(parts[name])
		if err != nil || found {
			return name, err
		}
	}
	return "", nil
}

func (c cleaner) holdsSecret(part json.RawMessage) (bool, error) {
	decoder := json.NewDecoder(bytes.NewReader(part))
	for {
		token, err := decoder.Token()
		if errors.Is(err, io.EOF) {
			return false, nil
		}
		if err != nil {
			return false, fmt.Errorf("decode the report: %w", err)
		}
		if text, ok := token.(string); ok && c.textHoldsSecret(text) {
			return true, nil
		}
	}
}

func (c cleaner) textHoldsSecret(text string) bool {
	if c.values != nil && c.values.Replace(text) != text {
		return true
	}
	return slices.ContainsFunc(apiKeyRegex.FindAllString(text, -1), c.isAPIKey)
}

func (c cleaner) isAPIKey(candidate string) bool {
	sum := sha256.Sum256([]byte(candidate))
	_, ok := c.keyHashes[hex.EncodeToString(sum[:])]
	return ok
}
