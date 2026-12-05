// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

func lockMeasuring(ctx context.Context, cache string, progress io.Writer) (func(), error) {
	name := filepath.Join(cache, "measure.lock")
	file, err := os.OpenFile(name, os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return nil, err
	}
	held, err := tryLock(file)
	if err != nil {
		return nil, errors.Join(err, file.Close())
	}
	if !held {
		fmt.Fprintf(progress, "Waiting for another run to release %s before measuring\n", name)
		if err := waitLock(ctx, file); err != nil {
			return nil, err
		}
	}
	return func() {
		if err := errors.Join(unlock(file), file.Close()); err != nil {
			fmt.Fprintln(progress, "cleanup:", err)
		}
	}, nil
}

func waitLock(ctx context.Context, file *os.File) error {
	done := make(chan error, 1)
	go func() { done <- lock(file) }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}
