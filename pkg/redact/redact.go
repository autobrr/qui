// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package redact

import (
	"bytes"
	"cmp"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

var sensitiveParams = []string{"apikey", "api_key", "passkey", "token", "password", "authkey", "torrent_pass"}

var sensitiveParamName = `(?i:` + strings.Join(sensitiveParams, "|") + `)`

var sensitiveParamNameRegex = regexp.MustCompile(sensitiveParamName)

var sensitiveParamRegex = regexp.MustCompile(`(` + sensitiveParamName + `)=([^&\s]*)`)

var proxyPathRegex = regexp.MustCompile(`(/proxy/)([^/]+)(/|$)`)

var pathTokenRegex = regexp.MustCompile(`^(.*\.)?[A-Za-z0-9_-]{24,}$`)

var urlInTextRegex = regexp.MustCompile(`(?:https?|udp|wss?)://[^\s"'<>]+|magnet:\?[^\s"'<>]+`)

func URLString(raw string) string {
	if raw == "" {
		return raw
	}

	parsed, err := url.Parse(raw)
	if err != nil {
		return unparsedURLRedacted(raw)
	}

	modified := false

	if parsed.User != nil {
		if _, hasPass := parsed.User.Password(); hasPass {
			parsed.User = url.UserPassword(parsed.User.Username(), "REDACTED")
			modified = true
		}
	}

	if strings.Contains(parsed.Path, "/proxy/") {
		newPath := proxyPathRegex.ReplaceAllString(parsed.Path, "${1}REDACTED${3}")
		if newPath != parsed.Path {
			parsed.Path = newPath
			parsed.RawPath = ""
			modified = true
		}
	}

	if segments := strings.Split(parsed.Path, "/"); len(segments) > 0 {
		segmentModified := false
		for i, segment := range segments {
			if pathTokenRegex.MatchString(segment) {
				segments[i] = pathTokenRegex.ReplaceAllString(segment, "${1}REDACTED")
				segmentModified = true
			}
		}
		if segmentModified {
			parsed.Path = strings.Join(segments, "/")
			parsed.RawPath = ""
			modified = true
		}
	}

	query := parsed.Query()
	for key, values := range query {
		if sensitiveParamNameRegex.MatchString(key) {
			query[key] = []string{"REDACTED"}
			modified = true
			continue
		}
		for i, value := range values {
			if strings.Contains(value, "://") {
				if redacted := URLString(value); redacted != value {
					values[i] = redacted
					modified = true
				}
			}
		}
	}

	if !modified {
		return raw
	}

	parsed.RawQuery = query.Encode()
	return parsed.String()
}

func URLHost(raw string) string {
	if raw == "" {
		return ""
	}
	if strings.Contains(raw, "://") {
		parsed, err := url.Parse(raw)
		if err != nil || parsed.Host == "" {
			return ""
		}
		return parsed.Host
	}
	if strings.ContainsAny(raw, "/?#@ \t\r\n") {
		return ""
	}
	return raw
}

func StripURLs(s string) string {
	if s == "" {
		return s
	}
	result := quotedURLInTextRegex.ReplaceAllStringFunc(s, func(quoted string) string {
		unquoted, err := strconv.Unquote(quoted)
		if err != nil {
			unquoted = quoted[1 : len(quoted)-1]
		}
		return `"` + cmp.Or(URLHost(unquoted), "REDACTED") + `"`
	})
	result = urlInTextRegex.ReplaceAllStringFunc(result, func(match string) string {
		trimmed := strings.TrimRight(match, ".,;:)")
		suffix := match[len(trimmed):]
		return cmp.Or(URLHost(trimmed), "REDACTED") + suffix
	})
	return String(result)
}

func URLError(err error) error {
	if err == nil {
		return nil
	}

	if urlErr, ok := errors.AsType[*url.Error](err); ok {
		return &url.Error{
			Op:  urlErr.Op,
			URL: URLString(urlErr.URL),
			Err: urlErr.Err,
		}
	}

	return err
}

var userinfoPasswordRegex = regexp.MustCompile(`(://[^/:@\s]+):([^@\s]+)@`)

var quotedURLInTextRegex = regexp.MustCompile(`"(?:https?|udp|wss?)://(?:[^"\\\n]|\\.)*"`)

func String(s string) string {
	if s == "" {
		return s
	}
	result := quotedURLInTextRegex.ReplaceAllStringFunc(s, quotedURLString)
	result = urlInTextRegex.ReplaceAllStringFunc(result, URLString)
	return regexRedact(result)
}

func quotedURLString(quoted string) string {
	unquoted, err := strconv.Unquote(quoted)
	if err != nil || !strings.Contains(quoted, `\`) {
		return `"` + URLString(quoted[1:len(quoted)-1]) + `"`
	}
	redacted := URLString(unquoted)
	if redacted == unquoted {
		return quoted
	}
	return strconv.Quote(redacted)
}

const sensitiveFieldName = `[A-Za-z0-9_.-]*(?i:key|pass|token|secret|auth)[A-Za-z0-9_.-]*`

const sensitiveJSONFieldName = `[A-Za-z0-9_. -]*(?i:key|pass|token|secret|auth)[A-Za-z0-9_. -]*`

const escapedQuotedValue = `\\"(?:[^"\\]|\\[^"\\]|\\\\(?:\\\\|\\"|[^"\\]))*\\"`

const flatJSONItem = `(?:[^\[\]{}"\\]|\\[^"\[\]{}]|"(?:[^"\\]|\\.)*"|` + escapedQuotedValue + `)`

var (
	jsonSecretFlatRegex    = regexp.MustCompile(`((\\?)"` + sensitiveJSONFieldName + `\\?"\s*:\s*)(?:\[` + flatJSONItem + `*\]|\{` + flatJSONItem + `*\})`)
	jsonSecretStringRegex  = regexp.MustCompile(`("` + sensitiveJSONFieldName + `"\s*:\s*)"(?:[^"\\]|\\.)*"`)
	jsonSecretScalarRegex  = regexp.MustCompile(`(\\?"` + sensitiveJSONFieldName + `\\?"\s*:\s*)[^\s,}\]"{\[\\]+`)
	escapedJSONSecretRegex = regexp.MustCompile(`(\\"` + sensitiveJSONFieldName + `\\"\s*:\s*)` + escapedQuotedValue)
	authorizationRegex     = regexp.MustCompile(`(?i)(authorization:[ \t]*)(?:[^\s"\\]|\\.)(?:="[^"\r\n]*"|[^\r\n"\\]|\\.)*`)
	keyValueSecretRegex    = regexp.MustCompile(`(^|[^A-Za-z0-9_.\-/@])(` + sensitiveFieldName + `:[ \t]*)(?:\[` + flatJSONItem + `*\]|\{` + flatJSONItem + `*\}|"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'|` + escapedQuotedValue + `|[^\s,;"'}\]]+)`)
)

var secretMarkers = [][]byte{[]byte("key"), []byte("pass"), []byte("token"), []byte("secret"), []byte("auth"), []byte("://"), []byte("magnet:?"), []byte("/proxy/")}

func HasSecretMarker(text []byte) bool {
	folded := bytes.ReplaceAll(bytes.ToLower(text), []byte("ſ"), []byte("s"))
	for _, marker := range secretMarkers {
		if bytes.Contains(folded, marker) {
			return true
		}
	}
	return false
}

func Text(s string) string {
	if s == "" {
		return s
	}
	result := jsonSecretFlatRegex.ReplaceAllString(s, `${1}${2}"REDACTED${2}"`)
	result = jsonSecretStringRegex.ReplaceAllString(result, `${1}"REDACTED"`)
	result = jsonSecretScalarRegex.ReplaceAllString(result, `${1}REDACTED`)
	result = escapedJSONSecretRegex.ReplaceAllString(result, `${1}\"REDACTED\"`)
	result = urlInTextRegex.ReplaceAllStringFunc(result, URLString)
	result = authorizationRegex.ReplaceAllString(result, `${1}REDACTED`)
	result = keyValueSecretRegex.ReplaceAllString(result, `${1}${2}REDACTED`)
	return String(result)
}

const minSecretLength = 6

func Secrets(s string, secrets []string) string {
	if s == "" {
		return s
	}
	if replacer := SecretsReplacer(secrets); replacer != nil {
		return replacer.Replace(s)
	}
	return s
}

func SecretsReplacer(secrets []string) *strings.Replacer {
	values := make([]string, 0, len(secrets))
	for _, secret := range secrets {
		if utf8.RuneCountInString(secret) >= minSecretLength {
			values = append(values, secret)
			values = append(values, jsonEscapedForms(secret)...)
		}
	}
	if len(values) == 0 {
		return nil
	}
	slices.SortFunc(values, func(a, b string) int {
		return cmp.Or(cmp.Compare(len(b), len(a)), strings.Compare(a, b))
	})
	values = slices.Compact(values)

	pairs := make([]string, 0, 2*len(values))
	for _, value := range values {
		pairs = append(pairs, value, "REDACTED")
	}
	return strings.NewReplacer(pairs...)
}

func jsonEscapedForms(secret string) []string {
	var forms []string
	for _, escapeHTML := range []bool{false, true} {
		for _, escapeJS := range []bool{false, true} {
			quoted, err := json.Marshal(secret, jsontext.EscapeForHTML(escapeHTML), jsontext.EscapeForJS(escapeJS))
			if err != nil {
				return nil
			}
			if form := string(quoted[1 : len(quoted)-1]); form != secret {
				forms = append(forms, form)
			}
		}
	}
	return forms
}

func unparsedURLRedacted(raw string) string {
	redacted := regexRedact(unparsedUserinfoRedacted(raw))
	if _, err := url.Parse(redacted); err == nil {
		return URLString(redacted)
	}
	return redacted
}

func unparsedUserinfoRedacted(raw string) string {
	_, rest, ok := strings.Cut(raw, "://")
	if !ok {
		return raw
	}
	authority := rest
	if end := strings.IndexAny(rest, "/?#"); end >= 0 {
		authority = rest[:end]
	}
	at := strings.LastIndex(authority, "@")
	if at < 0 {
		return raw
	}
	colon := strings.Index(authority[:at], ":")
	if colon < 0 {
		return raw
	}
	start := len(raw) - len(rest)
	return raw[:start+colon+1] + "REDACTED" + raw[start+at:]
}

func regexRedact(s string) string {
	result := sensitiveParamRegex.ReplaceAllString(s, "${1}=REDACTED")
	result = userinfoPasswordRegex.ReplaceAllString(result, "${1}:REDACTED@")
	result = proxyPathRegex.ReplaceAllString(result, "${1}REDACTED${3}")
	return result
}

func ProxyPath(path string) string {
	if path == "" || !strings.Contains(path, "/proxy/") {
		return path
	}
	return proxyPathRegex.ReplaceAllString(path, "${1}REDACTED${3}")
}

func BasicAuthUser(cred string) string {
	if cred == "" {
		return cred
	}
	idx := strings.Index(cred, ":")
	if idx < 0 {
		return cred
	}
	return cred[:idx+1] + "REDACTED"
}
