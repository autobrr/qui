// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package mcp

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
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
	linkMarkRounds = 8
	linkMarkSize   = 7
	hiddenHexRun   = "qui-hidden"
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
	return s.hideHashes(s.cutLinks(text))
}

func (s standIns) linkMark(shortHash uint32, back bool) uint32 {
	left, right := uint16(shortHash>>16), uint16(shortHash)
	for step := range linkMarkRounds {
		round := step
		if back {
			round = linkMarkRounds - 1 - step
			left, right = right, left
		}
		mixed := s.sum("link", []byte{byte(round), byte(right >> 8), byte(right)})
		left, right = right, left^binary.BigEndian.Uint16(mixed)
		if back {
			left, right = right, left
		}
	}
	return uint32(left)<<16 | uint32(right)
}

func (s standIns) markedLink(link string) string {
	origin, shortHash, _ := strings.CutLast(link, "#")
	plain, _ := strconv.ParseUint(shortHash, 16, 32)
	mark := s.linkMark(uint32(plain), false)
	return origin + "#" + standInPrefix + standInText.EncodeToString(binary.BigEndian.AppendUint32(nil, mark))
}

func isMarkedLink(link string) bool {
	origin, mark, found := strings.CutLast(link, "#"+standInPrefix)
	return found && len(mark) == linkMarkSize && strings.Trim(mark, standInLetters) == "" && secrets.Origin(origin) == origin
}

func (s standIns) unmarkedLink(link string) string {
	origin, mark, _ := strings.CutLast(link, "#"+standInPrefix)
	sealed, err := standInText.DecodeString(mark)
	if err != nil || !isMarkedLink(link) {
		return link
	}
	shortHash := s.linkMark(binary.BigEndian.Uint32(sealed), true)
	return origin + "#" + hex.EncodeToString(binary.BigEndian.AppendUint32(nil, shortHash))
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
		} else if end-at >= shortestHash {
			out.WriteString(text[copied:at])
			out.WriteString(hiddenHexRun)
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

func (s standIns) cutLinks(text string) string {
	var out strings.Builder
	copied := 0
	for from := 0; ; {
		link, found := nextLink(text, from)
		if !found {
			break
		}
		from = link.end
		whole := text[link.start:link.end]
		origin, cut := link.origin(text)
		switch {
		case secrets.IsStandIn(whole):
			out.WriteString(text[copied:link.start])
			out.WriteString(s.markedLink(whole))
		case cut:
			out.WriteString(text[copied:link.start])
			out.WriteString(origin)
			out.WriteString(cutLinkMark)
		default:
			continue
		}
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
	if !hasUser && (path == "" || path == "/") || isMarkedLink(text[l.start:l.end]) {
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
