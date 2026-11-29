// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package secrets

import (
	"errors"
	"slices"
	"sync"
)

var (
	ErrNoMatch   = errors.New("secrets: the Stand-in matches no saved value")
	ErrAmbiguous = errors.New("secrets: the Stand-in matches more than one saved value")
)

func Restore(a Audience, k Kind, sent string, saved func() ([]string, error)) (string, error) {
	return Restorer(a, k, saved)(sent)
}

func Restorer(a Audience, k Kind, saved func() ([]string, error)) func(sent string) (string, error) {
	index := sync.OnceValues(func() (map[string][]string, error) {
		values, err := saved()
		if err != nil {
			return nil, err
		}
		return indexSaved(values), nil
	})
	return func(sent string) (string, error) {
		if a.sees(k) || !IsStandIn(sent) {
			return sent, nil
		}
		index, err := index()
		if err != nil {
			return "", err
		}
		switch matches := index[sent]; len(matches) {
		case 0:
			return "", ErrNoMatch
		case 1:
			return matches[0], nil
		default:
			return "", ErrAmbiguous
		}
	}
}

func indexSaved(values []string) map[string][]string {
	index := make(map[string][]string, 2*len(values))
	for _, v := range values {
		if slices.Contains(index[v], v) {
			continue
		}
		index[v] = append(index[v], v)
		standIn := StandIn(v)
		index[standIn] = append(index[standIn], v)
	}
	return index
}
