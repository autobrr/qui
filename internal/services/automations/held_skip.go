// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package automations

import (
	"errors"

	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
)

var automationActor = qbittorrent.Actor{Kind: qbittorrent.ActorAutomation}

func writeSkippingHeld(batch []string, send func(batch []string) error) (sent, held []string, err error) {
	for len(batch) > 0 {
		err = send(batch)
		heldErr, ok := errors.AsType[*qbittorrent.HeldError](err)
		if !ok {
			return batch, held, err
		}
		heldHashes := infohash.NewSet(heldErr.Hashes...)
		var rest []string
		for _, raw := range batch {
			if hash, _ := infohash.Parse(raw); heldHashes.Has(hash) {
				held = append(held, raw)
			} else {
				rest = append(rest, raw)
			}
		}
		if len(rest) == len(batch) {
			return batch, held, err
		}
		batch = rest
	}
	return nil, held, nil
}
