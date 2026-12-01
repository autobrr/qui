// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package hardlinktree

import (
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"testing"
)

var (
	rollbackFuzzDirs    = []string{"", "d1", filepath.Join("d1", "d2"), "d3"}
	rollbackFuzzTargets = []string{"a.mkv", filepath.Join("d1", "b.mkv"), filepath.Join("d1", "d2", "c.mkv"), filepath.Join("d3", "e.mkv")}
)

const (
	rollbackFuzzTargetAbsent = iota
	rollbackFuzzTargetLinked
	rollbackFuzzTargetForeign
)

func snapshotTree(t *testing.T, root string) map[string]string {
	t.Helper()
	snapshot := map[string]string{}
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		if entry.IsDir() {
			snapshot[rel] = "dir"
			return nil
		}
		content, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		snapshot[rel] = string(content)
		return nil
	})
	if err != nil {
		t.Fatalf("walk %s: %v", root, err)
	}
	return snapshot
}

func buildRollbackFuzzLayout(t *testing.T, dirMask byte, targetStates []byte) (string, []string) {
	t.Helper()
	root := t.TempDir()
	sources := make([]string, 3)
	for i := range sources {
		sources[i] = filepath.Join(root, "src", fmt.Sprintf("s%d.mkv", i))
		if err := os.MkdirAll(filepath.Dir(sources[i]), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(sources[i], fmt.Appendf(nil, "source %d", i), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	tree := filepath.Join(root, "tree")
	for i, dir := range rollbackFuzzDirs {
		if dirMask&(1<<i) != 0 {
			if err := os.MkdirAll(filepath.Join(tree, dir), 0o755); err != nil {
				t.Fatal(err)
			}
		}
	}
	for i, state := range targetStates {
		target := filepath.Join(tree, rollbackFuzzTargets[i])
		switch state % 3 {
		case rollbackFuzzTargetLinked:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.Link(sources[int(state/3)%len(sources)], target); err != nil {
				t.Fatal(err)
			}
		case rollbackFuzzTargetForeign:
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(target, []byte("another torrent"), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
	return root, sources
}

func FuzzCreateThenRollbackRestoresTheTree(f *testing.F) {
	f.Add(byte(0b0011), []byte{rollbackFuzzTargetLinked, 0, 0, 0}, []byte{0, 0, 1, 1})
	f.Add(byte(0b1000), []byte{0, 0, 0, 0}, []byte{3, 2})
	f.Add(byte(0), []byte{0, rollbackFuzzTargetForeign, 0, 0}, []byte{0, 0, 1, 1})
	f.Add(byte(0b0111), []byte{rollbackFuzzTargetLinked, 0, 0, rollbackFuzzTargetLinked + 3}, []byte{0, 0, 2, 2, 3, 1})
	f.Add(byte(0), []byte{0, 0, 0, 0}, []byte{0, 0, 0, 1})
	f.Fuzz(func(t *testing.T, dirMask byte, targetStates, planBytes []byte) {
		if len(targetStates) > len(rollbackFuzzTargets) {
			targetStates = targetStates[:len(rollbackFuzzTargets)]
		}
		if len(planBytes) < 2 || len(planBytes) > 12 {
			t.Skip()
		}
		root, sources := buildRollbackFuzzLayout(t, dirMask, targetStates)
		tree := filepath.Join(root, "tree")
		plan := &TreePlan{RootDir: tree}
		for i := 0; i+1 < len(planBytes); i += 2 {
			plan.Files = append(plan.Files, FilePlan{
				SourcePath: sources[int(planBytes[i+1])%len(sources)],
				TargetPath: filepath.Join(tree, rollbackFuzzTargets[int(planBytes[i])%len(rollbackFuzzTargets)]),
			})
		}

		before := snapshotTree(t, root)
		created, err := Create(plan)
		if err == nil {
			if err := created.Rollback(); err != nil {
				t.Fatalf("rollback: %v", err)
			}
		}
		after := snapshotTree(t, root)
		if !maps.Equal(before, after) {
			t.Fatalf("Create (error %v) and rollback changed the tree\nbefore: %v\nafter:  %v", err, before, after)
		}
	})
}
