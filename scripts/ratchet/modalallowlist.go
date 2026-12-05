// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"os/exec"
	"slices"
)

const modalAllowlistPath = "web/scripts/modal-migration-allowlist.json"

func modalAllowlistGrowth(base string) ([]string, error) {
	raw, err := os.ReadFile(modalAllowlistPath)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var now map[string]string
	if err := json.Unmarshal(raw, &now); err != nil {
		return nil, fmt.Errorf("%s: %w", modalAllowlistPath, err)
	}
	baseRaw, showErr := showAtBase(base, modalAllowlistPath)
	if showErr != nil {
		fmt.Printf("ratchet: no %s at %s, skipping its growth check\n", modalAllowlistPath, base)
		baseRaw = raw
	}
	var was map[string]string
	if err := json.Unmarshal(baseRaw, &was); err != nil {
		return nil, fmt.Errorf("%s at %s: %w", modalAllowlistPath, base, err)
	}
	return modalAllowlistProblems(now, was), nil
}

func modalAllowlistProblems(now, was map[string]string) []string {
	var problems []string
	for _, file := range slices.Sorted(maps.Keys(now)) {
		if _, ok := was[file]; !ok {
			problems = append(problems, fmt.Sprintf("%s: %s is new. This list only shrinks: open the modal with ResponsiveDialog or ConfirmDialog from web/src/components/kit, as docs/adr/0116-every-modal-goes-through-the-responsive-dialog-seam.md says, and delete the entry.", modalAllowlistPath, file))
		}
	}
	return problems
}

func showAtBase(base, path string) ([]byte, error) {
	//nolint:gosec // the developer or CI picks -base
	return exec.CommandContext(context.Background(), "git", "show", base+":"+path).Output()
}
