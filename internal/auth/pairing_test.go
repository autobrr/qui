// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package auth

import (
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func TestPairingRedeem(t *testing.T) {
	verifier := oauth2.GenerateVerifier()
	challenge := oauth2.S256ChallengeFromVerifier(verifier)
	approved := Pairing{SessionToken: "session", ManageTorrents: true}

	for _, tc := range []struct {
		name string
		wait time.Duration
		want bool
	}{
		{"just before the code expires", pairingLifetime - time.Nanosecond, true},
		{"when the code expires", pairingLifetime, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				pairings := NewPairings()
				code, err := pairings.Approve(challenge, approved)
				require.NoError(t, err)
				time.Sleep(tc.wait)

				pairing, ok := pairings.Redeem(code, verifier)
				require.Equal(t, tc.want, ok)
				if tc.want {
					require.Equal(t, approved, pairing)
				}
			})
		})
	}
}

func TestPairingRedeemGivesACodeToOneOfManyCallers(t *testing.T) {
	verifier := oauth2.GenerateVerifier()
	pairings := NewPairings()
	code, err := pairings.Approve(oauth2.S256ChallengeFromVerifier(verifier), Pairing{})
	require.NoError(t, err)

	results := make(chan bool, 20)
	for range cap(results) {
		go func() {
			_, ok := pairings.Redeem(code, verifier)
			results <- ok
		}()
	}
	redeemed := 0
	for range cap(results) {
		if <-results {
			redeemed++
		}
	}
	require.Equal(t, 1, redeemed)
}

func TestPairingApproveRefusesMalformedChallenge(t *testing.T) {
	valid := oauth2.S256ChallengeFromVerifier(oauth2.GenerateVerifier())
	for name, challenge := range map[string]string{
		"43 characters that decode to 31 bytes": strings.Repeat("A", 42) + "\n",
		"44 characters that decode to 32 bytes": valid[:20] + "\n" + valid[20:],
		"unused bits not zero":                  strings.Repeat("A", 42) + "B",
	} {
		t.Run(name, func(t *testing.T) {
			_, err := NewPairings().Approve(challenge, Pairing{})
			require.ErrorIs(t, err, ErrInvalidPairingChallenge)
		})
	}
}

func TestPairingApproveHoldsALimitedNumberOfCodes(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		challenge := oauth2.S256ChallengeFromVerifier(oauth2.GenerateVerifier())
		pairings := NewPairings()
		for range maxPendingPairing {
			_, err := pairings.Approve(challenge, Pairing{})
			require.NoError(t, err)
		}
		_, err := pairings.Approve(challenge, Pairing{})
		require.ErrorIs(t, err, ErrTooManyPairings)

		time.Sleep(pairingLifetime)
		_, err = pairings.Approve(challenge, Pairing{})
		require.NoError(t, err)
		require.Len(t, pairings.pending, 1)
	})
}
