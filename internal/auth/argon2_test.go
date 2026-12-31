// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package auth

import (
	"testing"
)

func TestVerifyPasswordRejectsInvalidDecodedParams(t *testing.T) {
	cases := []struct {
		name string
		hash string
	}{
		{
			name: "zero memory",
			hash: "$argon2id$v=19$m=0,t=1,p=1$c2FsdA$aGFzaA",
		},
		{
			name: "zero iterations",
			hash: "$argon2id$v=19$m=65536,t=0,p=1$c2FsdA$aGFzaA",
		},
		{
			name: "zero parallelism",
			hash: "$argon2id$v=19$m=65536,t=1,p=0$c2FsdA$aGFzaA",
		},
		{
			name: "empty hash",
			hash: "$argon2id$v=19$m=65536,t=1,p=1$c2FsdA$",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ok, err := VerifyPassword("secret", tc.hash)
			if err == nil {
				t.Fatalf("VerifyPassword(%q) returned nil error (ok=%v), want error", tc.hash, ok)
			}
			if ok {
				t.Fatalf("VerifyPassword(%q) returned ok=true, want false", tc.hash)
			}
		})
	}
}

func TestHashAndVerifyPassword(t *testing.T) {
	encoded, err := HashPassword("correct-horse")
	if err != nil {
		t.Fatalf("HashPassword() error = %v", err)
	}
	ok, err := VerifyPassword("correct-horse", encoded)
	if err != nil || !ok {
		t.Fatalf("VerifyPassword(valid) = (%v, %v), want (true, nil)", ok, err)
	}
	ok, err = VerifyPassword("wrong-password", encoded)
	if err != nil || ok {
		t.Fatalf("VerifyPassword(invalid) = (%v, %v), want (false, nil)", ok, err)
	}
}
