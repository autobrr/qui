// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package auth

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"maps"
	"sync"
	"time"

	"golang.org/x/oauth2"
)

const (
	pairingLifetime   = time.Minute
	maxPendingPairing = 16
)

var (
	ErrInvalidPairingChallenge = errors.New("code challenge is not the base64url form of a SHA-256 hash")
	ErrTooManyPairings         = errors.New("too many pending pairings")
)

type Pairing struct {
	SessionToken   string
	ManageTorrents bool
}

type pendingPairing struct {
	Pairing
	codeChallenge string
	expires       time.Time
}

type Pairings struct {
	mu      sync.Mutex
	pending map[string]pendingPairing
}

func NewPairings() *Pairings {
	return &Pairings{pending: make(map[string]pendingPairing)}
}

func (p *Pairings) Approve(codeChallenge string, pairing Pairing) (string, error) {
	hash, err := base64.RawURLEncoding.Strict().DecodeString(codeChallenge)
	if err != nil || len(hash) != sha256.Size || len(codeChallenge) != base64.RawURLEncoding.EncodedLen(sha256.Size) {
		return "", ErrInvalidPairingChallenge
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	maps.DeleteFunc(p.pending, func(_ string, pending pendingPairing) bool { return !now.Before(pending.expires) })
	if len(p.pending) >= maxPendingPairing {
		return "", ErrTooManyPairings
	}
	code := oauth2.GenerateVerifier()
	p.pending[code] = pendingPairing{Pairing: pairing, codeChallenge: codeChallenge, expires: now.Add(pairingLifetime)}
	return code, nil
}

func (p *Pairings) Redeem(code, codeVerifier string) (Pairing, bool) {
	p.mu.Lock()
	pending, ok := p.pending[code]
	delete(p.pending, code)
	p.mu.Unlock()

	if !ok || !time.Now().Before(pending.expires) {
		return Pairing{}, false
	}
	challenge := oauth2.S256ChallengeFromVerifier(codeVerifier)
	if subtle.ConstantTimeCompare([]byte(challenge), []byte(pending.codeChallenge)) != 1 {
		return Pairing{}, false
	}
	return pending.Pairing, true
}
