// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package models_test

import (
	"encoding/json/v2"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
)

func FuzzInstanceSelectionRoundTrip(f *testing.F) {
	f.Add([]byte{}, byte(0))
	f.Add([]byte{1, 2, 1}, byte(1))
	f.Add([]byte{1, 2}, byte(3))
	f.Fuzz(func(t *testing.T, keys []byte, target byte) {
		listed := map[byte]bool{}
		refs := []models.InstanceReference{}
		for _, key := range keys {
			if !listed[key] {
				refs = append(refs, models.InstanceReference{Key: fmt.Sprintf("%032x", key)})
				listed[key] = true
			}
		}
		for _, mode := range []models.InstanceSelectionMode{models.SelectOnly, models.SelectExcept} {
			selection := models.InstanceSelection{Mode: mode, Instances: refs}
			data, err := json.Marshal(selection)
			require.NoError(t, err)
			var got models.InstanceSelection
			require.NoError(t, json.Unmarshal(data, &got))
			require.Equal(t, selection, got)
			require.Equal(t, listed[target] == (mode == models.SelectOnly), got.Includes(fmt.Sprintf("%032x", target)))
		}
	})
}
