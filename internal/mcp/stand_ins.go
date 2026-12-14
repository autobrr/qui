// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/secrets"
	"github.com/autobrr/qui/pkg/infohash"
)

const (
	standInPrefix  = "qui-"
	standInTagSize = 10
	v1StandInSize  = 48
	v2StandInSize  = 68
	multihashV2    = "1220"
	shortestHash   = 40
	standInLetters = "abcdefghijklmnopqrstuvwxyz234567"
	magnetScheme   = "magnet"
	cutLinkMark    = "/..."
	linkSeparator  = "://"
)

var standInText = base32.NewEncoding(standInLetters).WithPadding(base32.NoPadding)

type standInSecret []byte

func newStandInSecret() standInSecret {
	secret := make([]byte, sha256.Size)
	_, _ = rand.Read(secret)
	return secret
}

func (secret standInSecret) forKey(key *models.APIKey) standIns {
	id := 0
	if key != nil {
		id = key.ID
	}
	return standIns{key: keyedSum(secret, "key", strconv.AppendInt(nil, int64(id), 10))}
}

type standIns struct {
	key []byte
}

func keyedSum(key []byte, label string, value []byte) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(label))
	mac.Write(value)
	return mac.Sum(nil)
}

func (s standIns) sum(label string, value []byte) []byte {
	return keyedSum(s.key, label, value)
}

func (s standIns) of(hash infohash.Hash) string {
	raw, _ := hex.DecodeString(hash.String())
	tag := s.sum("tag", raw)[:standInTagSize]
	sealed := make([]byte, standInTagSize+len(raw))
	copy(sealed, tag)
	subtle.XORBytes(sealed[standInTagSize:], raw, s.sum("pad", tag))
	return standInPrefix + standInText.EncodeToString(sealed)
}

func (s standIns) hash(body string) (string, bool) {
	sealed, err := standInText.DecodeString(body)
	if err != nil || len(sealed) <= standInTagSize {
		return "", false
	}
	tag, raw := sealed[:standInTagSize], sealed[standInTagSize:]
	subtle.XORBytes(raw, raw, s.sum("pad", tag))
	if !hmac.Equal(tag, s.sum("tag", raw)[:standInTagSize]) {
		return "", false
	}
	return hex.EncodeToString(raw), true
}

func (s standIns) hideText(text string) string {
	return s.hideHashes(cutLinks(text))
}

func (s standIns) hideHashes(text string) string {
	var out strings.Builder
	copied := 0
	for at := 0; at < len(text); {
		if !isHexDigit(text[at]) {
			at++
			continue
		}
		end := at
		for end < len(text) && isHexDigit(text[end]) {
			end++
		}
		if hash, found := hashAtEndOf(text, at, end); found {
			out.WriteString(text[copied : end-len(hash.String())])
			out.WriteString(s.of(hash))
			copied = end
		}
		at = end
	}
	if copied == 0 {
		return text
	}
	out.WriteString(text[copied:])
	return out.String()
}

func hashAtEndOf(text string, at, end int) (infohash.Hash, bool) {
	run := text[at:end]
	if len(run) < shortestHash {
		return infohash.Hash{}, false
	}
	runs := [2]string{run}
	if at > 0 && text[at-1] == '%' {
		runs[1] = run[2:]
	}
	for _, run := range runs {
		for _, hex := range [2]string{run, strings.TrimPrefix(run, multihashV2)} {
			if hash, err := infohash.Parse(hex); err == nil {
				return hash, true
			}
		}
	}
	return infohash.Hash{}, false
}

func (s standIns) restoreText(text string) (string, error) {
	if link, cut := firstCutLink(text); cut {
		return "", fmt.Errorf("%s is a link that qui cut: qui gives an MCP client no link past its host, and no tool takes a cut link back, so do this in qui", link)
	}
	restored, err := s.restoreStandIns(text)
	if err != nil || restored == text {
		return text, err
	}
	if link, found := s.linkWithStandIn(text); found {
		return "", fmt.Errorf("%s is a link with a torrent hash of qui in it: a link takes the hash out of qui, so no tool takes it, and the user does this in qui", link)
	}
	return restored, nil
}

func (s standIns) restoreStandIns(text string) (string, error) {
	var out strings.Builder
	rest := text
	var last byte
	for {
		before, after, found := strings.Cut(rest, standInPrefix)
		if !found {
			break
		}
		out.WriteString(before)
		if before != "" {
			last = before[len(before)-1]
		}
		body := after[:len(after)-len(strings.TrimLeft(after, standInLetters))]
		hash, size, ok := s.hashAtStartOf(body)
		switch {
		case ok && (isHexDigit(last) || size < len(after) && isHexDigit(after[size])):
			return "", fmt.Errorf("%q has a torrent hash of qui with a letter or a digit joined to it; pass the hash as it came, with nothing joined to it", text)
		case ok:
			out.WriteString(hash)
			rest, last = after[size:], hash[len(hash)-1]
		case len(body) >= v1StandInSize:
			return "", fmt.Errorf("%s%s is not a torrent hash that this qui gave to this API key since it started; search for the torrent again", standInPrefix, body)
		default:
			out.WriteString(standInPrefix)
			rest, last = after, standInPrefix[len(standInPrefix)-1]
		}
	}
	if len(rest) == len(text) {
		return text, nil
	}
	out.WriteString(rest)
	return out.String(), nil
}

func (s standIns) linkWithStandIn(text string) (string, bool) {
	holds := func(link string) bool {
		restored, err := s.restoreStandIns(link)
		return err != nil || restored != link
	}
	for from := 0; ; {
		link, found := nextLink(text, from)
		if !found {
			break
		}
		if whole := text[link.start:link.end]; holds(whole) {
			return whole, true
		}
		from = link.end
	}
	for from := 0; ; {
		colon := strings.IndexByte(text[from:], ':')
		if colon < 0 {
			return "", false
		}
		colon += from
		from = colon + 1
		start := colon - len(magnetScheme)
		if start < 0 || !strings.EqualFold(text[start:colon], magnetScheme) {
			continue
		}
		from = linkEnd(text, colon)
		if whole := text[start:from]; holds(whole) {
			return whole, true
		}
	}
}

func (s standIns) hashAtStartOf(body string) (string, int, bool) {
	for _, size := range []int{v2StandInSize, v1StandInSize} {
		if len(body) < size {
			continue
		}
		if hash, ok := s.hash(body[:size]); ok {
			return hash, size, true
		}
	}
	return "", 0, false
}

type linkSpan struct {
	start, schemeEnd, hostStart, hostEnd, end int
}

func nextLink(text string, from int) (linkSpan, bool) {
	for at := from; at < len(text); {
		colon := strings.IndexByte(text[at:], ':')
		if colon < 0 {
			break
		}
		colon += at
		hostStart, separates := afterTwoSlashes(text, colon+1)
		if !separates {
			at = colon + 1
			continue
		}
		start := colon
		for start > from && isSchemeByte(text[start-1]) {
			start--
		}
		for start < colon && !isASCIILetter(text[start]) {
			start++
		}
		if start == colon {
			at = hostStart
			continue
		}
		end := linkEnd(text, hostStart)
		hostEnd := hostStart
		for hostEnd < end && strings.IndexByte(`/?#\`, text[hostEnd]) < 0 {
			hostEnd++
		}
		return linkSpan{start: start, schemeEnd: colon, hostStart: hostStart, hostEnd: hostEnd, end: end}, true
	}
	return linkSpan{}, false
}

func afterTwoSlashes(text string, at int) (int, bool) {
	for range 2 {
		at = afterBackslashes(text, at)
		if at == len(text) || text[at] != '/' {
			return 0, false
		}
		at++
	}
	return at, true
}

func afterBackslashes(text string, at int) int {
	for at < len(text) && text[at] == '\\' {
		at++
	}
	return at
}

func linkEnd(text string, at int) int {
	for at < len(text) {
		next := afterBackslashes(text, at)
		if next == len(text) || endsLink(text[next]) {
			return at
		}
		at = next + 1
	}
	return at
}

func cutLinks(text string) string {
	var out strings.Builder
	copied := 0
	for from := 0; ; {
		link, found := nextLink(text, from)
		if !found {
			break
		}
		from = link.end
		origin, cut := link.origin(text)
		if !cut {
			continue
		}
		out.WriteString(text[copied:link.start])
		out.WriteString(origin)
		out.WriteString(cutLinkMark)
		copied = link.end
	}
	if copied == 0 {
		return text
	}
	out.WriteString(text[copied:])
	return out.String()
}

func (l linkSpan) origin(text string) (string, bool) {
	authority := text[l.hostStart:l.hostEnd]
	_, host, hasUser := strings.CutLast(authority, "@")
	if !hasUser {
		host = authority
	}
	path := strings.ReplaceAll(text[l.hostEnd:l.end], `\`, "")
	if !hasUser && (path == "" || path == "/") || secrets.IsStandIn(text[l.start:l.end]) {
		return "", false
	}
	return text[l.start:l.schemeEnd] + linkSeparator + host, true
}

func firstCutLink(text string) (string, bool) {
	for from := 0; ; {
		link, found := nextLink(text, from)
		if !found {
			return "", false
		}
		if strings.HasPrefix(text[link.hostEnd:link.end], cutLinkMark) {
			return text[link.start:link.end], true
		}
		from = link.end
	}
}

func isASCIILetter(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z'
}

func isASCIIAlnum(c byte) bool {
	return isASCIILetter(c) || c >= '0' && c <= '9'
}

func isHexDigit(c byte) bool {
	return c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F'
}

func isSchemeByte(c byte) bool {
	return isASCIIAlnum(c) || c == '+' || c == '-' || c == '.'
}

func endsLink(c byte) bool {
	return c <= ' ' || c == '"' || c == '\'' || c == '<' || c == '>' || c == '`' || c == 0x7f
}
