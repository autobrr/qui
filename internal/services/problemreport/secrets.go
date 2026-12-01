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
	Values      []string
	Credentials []string
	KeyHashes   map[string]struct{}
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
	keep := func(into *[]string, values ...string) {
		for _, value := range values {
			if value = strings.TrimSpace(value); value != "" {
				*into = append(*into, value)
			}
		}
	}
	add := func(values ...string) { keep(&secrets.Values, values...) }
	if s.Config != nil {
		config := configSecrets(s.Config())
		keep(&secrets.Credentials, config.Values...)
		add(config.UserNames...)
		for _, address := range config.Addresses {
			add(addressForms(address)...)
		}
	}
	stored, err := s.Stored.Read(ctx)
	if err != nil {
		return Secrets{}, fmt.Errorf("read the stored secrets: %w", err)
	}
	keep(&secrets.Credentials, stored.Values...)
	add(stored.UserNames...)
	for _, address := range stored.Addresses {
		add(addressForms(address)...)
	}
	for _, target := range stored.NotificationURLs {
		values, password := notificationURLSecrets(target)
		add(values...)
		keep(&secrets.Credentials, password)
	}
	for _, hash := range stored.KeyHashes {
		secrets.KeyHashes[hash] = struct{}{}
	}
	return secrets, nil
}

var hostCredentialSchemes = map[string]bool{
	"notifiarr": true, "notifiarrapi": true, "pushover": true, "pushbullet": true, "ifttt": true, "wecom": true,
}

func notificationURLSecrets(raw string) (secrets []string, password string) {
	secrets = []string{raw}
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return secrets, ""
	}
	if parsed.User != nil {
		password, _ = parsed.User.Password()
		secrets = append(secrets, parsed.User.Username())
	}
	if hostCredentialSchemes[parsed.Scheme] {
		secrets = append(secrets, parsed.Host)
	}
	for segment := range strings.SplitSeq(parsed.Path, "/") {
		if !urlStructureWords[strings.ToLower(segment)] {
			secrets = append(secrets, segment)
		}
	}
	return secrets, password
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

const apiKeyLength = 64

var hexRunRegex = regexp.MustCompile(`[0-9a-f]{64,}`)

var licensePathRegex = regexp.MustCompile(`/api/license/[^/?#\s"'<>\\]+`)

var licenseRoutes = map[string]bool{"licensed": true, "licenses": true, "activate": true, "validate": true, "refresh": true}

type cleaner struct {
	values    *strings.Replacer
	words     redact.WordReplacer
	keyHashes map[string]struct{}
}

func newCleaner(secrets Secrets) cleaner {
	return cleaner{
		values:    redact.SecretsReplacer(slices.Concat(secrets.Values, secrets.Credentials)),
		words:     redact.ShortSecretsReplacer(secrets.Credentials),
		keyHashes: secrets.KeyHashes,
	}
}

func (c cleaner) clean(text string) string {
	if text == "" {
		return text
	}
	if c.values != nil {
		text = c.values.Replace(text)
	}
	text = c.words.Replace(text)
	if len(c.keyHashes) > 0 {
		text = hexRunRegex.ReplaceAllStringFunc(text, c.removeAPIKeys)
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
	case json.Number:
		if cleaned := c.clean(v.String()); cleaned != v.String() {
			return cleaned
		}
		return v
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
	var logs ReportLogs
	if err := json.Unmarshal(parts["logs"], &logs); err != nil {
		return "", fmt.Errorf("decode the report logs: %w", err)
	}
	if slices.ContainsFunc(logs.Lines, c.textHoldsSecret) {
		return "logs", nil
	}
	delete(parts, "submissionId")
	delete(parts, "startedFrom")
	delete(parts, "logs")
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
	decoder.UseNumber()
	for {
		token, err := decoder.Token()
		if errors.Is(err, io.EOF) {
			return false, nil
		}
		if err != nil {
			return false, fmt.Errorf("decode the report: %w", err)
		}
		switch v := token.(type) {
		case string:
			if c.textHoldsSecret(v) {
				return true, nil
			}
		case json.Number:
			if c.textHoldsSecret(v.String()) {
				return true, nil
			}
		}
	}
}

func (c cleaner) textHoldsSecret(text string) bool {
	if c.values != nil && c.values.Replace(text) != text || c.words.Replace(text) != text {
		return true
	}
	return slices.ContainsFunc(hexRunRegex.FindAllString(text, -1), func(run string) bool {
		return c.removeAPIKeys(run) != run
	})
}

func (c cleaner) removeAPIKeys(run string) string {
	var out strings.Builder
	last := 0
	for i := 0; i+apiKeyLength <= len(run); i++ {
		if c.isAPIKey(run[i : i+apiKeyLength]) {
			out.WriteString(run[last:i])
			out.WriteString("REDACTED")
			last = i + apiKeyLength
			i = last - 1
		}
	}
	if last == 0 {
		return run
	}
	out.WriteString(run[last:])
	return out.String()
}

func (c cleaner) isAPIKey(candidate string) bool {
	sum := sha256.Sum256([]byte(candidate))
	_, ok := c.keyHashes[hex.EncodeToString(sum[:])]
	return ok
}
