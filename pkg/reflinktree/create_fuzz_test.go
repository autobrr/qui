// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package reflinktree

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"testing"

	"github.com/autobrr/qui/pkg/hardlinktree"
)

func symlinkOrSkip(t *testing.T, oldname, newname string) {
	t.Helper()
	if err := os.Symlink(oldname, newname); err != nil {
		if runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(1314)) {
			t.Skip("creating symlinks requires privilege on this Windows host")
		}
		t.Fatal(err)
	}
}

type treeEntry struct {
	info    os.FileInfo
	content string
	link    string
}

func snapshotTree(t *testing.T, root string) map[string]treeEntry {
	t.Helper()
	tree := map[string]treeEntry{}
	err := filepath.WalkDir(root, func(p string, _ fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := os.Lstat(p)
		if err != nil {
			return err
		}
		entry := treeEntry{info: info}
		switch {
		case info.Mode().IsRegular():
			data, err := os.ReadFile(p)
			if err != nil {
				return err
			}
			entry.content = string(data)
		case info.Mode()&fs.ModeSymlink != 0:
			if entry.link, err = os.Readlink(p); err != nil {
				return err
			}
		}
		tree[p] = entry
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return tree
}

func requireSameTree(t *testing.T, step string, want, got map[string]treeEntry) {
	t.Helper()
	for p, w := range want {
		g, ok := got[p]
		switch {
		case !ok:
			t.Fatalf("%s: %s is gone", step, p)
		case w.info.Mode().Type() != g.info.Mode().Type():
			t.Fatalf("%s: %s changed from %v to %v", step, p, w.info.Mode().Type(), g.info.Mode().Type())
		case w.info.Mode().IsRegular() && (!os.SameFile(w.info, g.info) || w.content != g.content):
			t.Fatalf("%s: %s is another file now", step, p)
		case w.link != g.link:
			t.Fatalf("%s: symlink %s points to %q, not %q", step, p, g.link, w.link)
		}
	}
	for p := range got {
		if _, ok := want[p]; !ok {
			t.Fatalf("%s: %s is left behind", step, p)
		}
	}
}

var (
	reflinkRoots   = []string{"dst", "dst/a", "new", "dst/c", "src"}
	reflinkTargets = []string{
		"dst/a/b", "dst/b", "dst/c/s0", "dst/c/n", "dst/a/a/f", "dst/A/x", "dst/n", "new/n",
		"src/s0", "dst/a", "new/a/b/c", "dst/c", "dst/b/x", "dst",
	}
	fileSources = []string{"src/s0", "src/s1", "src/l", "src/missing"}
)

func FuzzCreateRollbackRestoresTree(f *testing.F) {
	fuzzReflinkTree(f, fileSources, [][]byte{
		{0x00, 0, 0, 0x00},
		{0x1f, 0, 3, 0x06, 0x17, 0x22, 0x03},
		{0x07, 2, 2, 0x04, 0x15, 0x29},
		{0x13, 3, 3, 0x02, 0x03, 0x16, 0x07},
		{0x00, 1, 2, 0x0a, 0x1b, 0x37},
	})
}

func fuzzReflinkTree(f *testing.F, sources []string, seeds [][]byte) {
	if supported, reason := SupportsReflink(f.TempDir()); !supported {
		f.Skipf("reflink not supported: %s", reason)
	}
	for _, seed := range seeds {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, data []byte) {
		next := func() byte {
			if len(data) == 0 {
				return 0
			}
			b := data[0]
			data = data[1:]
			return b
		}
		tmp := t.TempDir()
		in := func(rel string) string { return filepath.Join(tmp, filepath.FromSlash(rel)) }
		must := func(err error) {
			if err != nil {
				t.Fatal(err)
			}
		}
		must(os.Mkdir(in("src"), 0o750))
		must(os.WriteFile(in("src/s0"), []byte("zero"), 0o600))
		must(os.WriteFile(in("src/s1"), []byte("one"), 0o600))
		symlinkOrSkip(t, "s0", in("src/l"))
		existing := next()
		for i, step := range []struct {
			parent string
			make   func()
		}{
			{"", func() { must(os.Mkdir(in("dst"), 0o750)) }},
			{"dst", func() { must(os.Mkdir(in("dst/a"), 0o750)) }},
			{"dst/a", func() { must(os.WriteFile(in("dst/a/b"), []byte("user"), 0o600)) }},
			{"dst", func() { must(os.WriteFile(in("dst/b"), []byte("user2"), 0o600)) }},
			{"dst", func() { symlinkOrSkip(t, filepath.FromSlash("../src"), in("dst/c")) }},
		} {
			if existing&(1<<i) == 0 {
				continue
			}
			if _, err := os.Lstat(in(step.parent)); step.parent != "" && err != nil {
				continue
			}
			step.make()
		}
		plan := &hardlinktree.TreePlan{RootDir: in(reflinkRoots[int(next())%len(reflinkRoots)])}
		for range 1 + int(next()%4) {
			b := next()
			plan.Files = append(plan.Files, hardlinktree.FilePlan{
				SourcePath: in(sources[int(b>>4)%len(sources)]),
				TargetPath: in(reflinkTargets[int(b&0x0f)%len(reflinkTargets)]),
			})
		}
		before := snapshotTree(t, tmp)

		created, err := Create(plan)
		if err != nil {
			if errors.Is(err, hardlinktree.ErrRollbackFailed) {
				t.Fatalf("rollback failed: %v", err)
			}
			requireSameTree(t, "failed create", before, snapshotTree(t, tmp))
			return
		}

		for _, fp := range plan.Files {
			target, err := os.Lstat(fp.TargetPath)
			if err != nil || !target.Mode().IsRegular() {
				t.Fatalf("planned target %s is not a regular file: %v", fp.TargetPath, err)
			}
			want, err := os.ReadFile(fp.SourcePath)
			if err != nil {
				t.Fatal(err)
			}
			got, err := os.ReadFile(fp.TargetPath)
			if err != nil || string(got) != string(want) {
				t.Fatalf("target %s holds %q, not the %q of %s", fp.TargetPath, got, want, fp.SourcePath)
			}
		}
		afterCreate := snapshotTree(t, tmp)
		for p, entry := range before {
			after, ok := afterCreate[p]
			if !ok || entry.info.Mode().Type() != after.info.Mode().Type() || (entry.info.Mode().IsRegular() && (!os.SameFile(entry.info, after.info) || entry.content != after.content)) {
				t.Fatalf("create changed the existing %s", p)
			}
		}

		if err := created.Rollback(); err != nil {
			t.Fatalf("rollback: %v", err)
		}
		requireSameTree(t, "rollback", before, snapshotTree(t, tmp))
	})
}
