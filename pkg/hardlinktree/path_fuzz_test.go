// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package hardlinktree_test

import (
	"strings"
	"testing"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/pkg/hardlinktree"
)

func FuzzValidateTorrentPathAcceptedStaysInsideBase(f *testing.F) {
	for _, seed := range []string{
		"Show/ep.mkv",
		"Show/Season 1/ep.mkv",
		"a/./b//c",
		"..a/b..",
		"a/..",
		"a/../../x",
		"./C:/..",
		`a\..\..\x`,
		"/x",
		"C:/x",
		"1:payload",
		"00/:/..",
		"CON .txt",
		"\xff/\xfe",
	} {
		f.Add(seed)
	}
	destinations := []struct {
		d    fsops.PathDialect
		base string
	}{
		{fsops.SlashPaths, "/base/dir"},
		{fsops.WindowsPaths, `C:\base\dir`},
		{fsops.WindowsPaths, `\\server\share\dir`},
	}
	f.Fuzz(func(t *testing.T, name string) {
		for _, dest := range destinations {
			if hardlinktree.ValidateTorrentPath(dest.d, name) != nil {
				continue
			}
			target := dest.d.Join(dest.base, dest.d.FromSlash(name))
			rel, err := dest.d.Rel(dest.base, target)
			if err != nil {
				t.Fatalf("%q is accepted for %q and lands at %q: %v", name, dest.base, target, err)
			}
			if rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+dest.d.Separator()) {
				t.Fatalf("%q is accepted for %q and lands at %q, which is not inside it", name, dest.base, target)
			}
			if dest.d == fsops.WindowsPaths && strings.Contains(rel, ":") {
				t.Fatalf("%q is accepted for %q and lands at %q, where a colon names a stream of another file", name, dest.base, target)
			}
		}
	})
}

func FuzzPlansKeepTargetsInsideRoot(f *testing.F) {
	for _, seed := range []struct {
		base, torrentName string
		layout            uint8
		name1, name2      string
	}{
		{"/base/dir", "Show", 0, "Show/ep.mkv", "Show/Sub/ep.mkv"},
		{`C:\base\dir`, "Show", 1, "Show/ep.mkv", "ep.mkv"},
		{`\\server\share`, "..", 2, "ep.mkv", "a/../.."},
		{"/", ".", 2, "a/.", "a/b/.."},
		{`C:\`, "x.mkv", 1, "x.mkv", "C:/x"},
		{`\\server\share\..`, "a/../..", 1, "..a/b..", "./C:/.."},
		{"//x/../", "Show", 0, "a//b", "a/./b"},
		{`\\000000\0000`, "0", 2, "0aa", "0/"},
	} {
		f.Add(seed.base, seed.torrentName, seed.layout, seed.name1, seed.name2)
	}
	layouts := []hardlinktree.ContentLayout{hardlinktree.LayoutOriginal, hardlinktree.LayoutSubfolder, hardlinktree.LayoutNoSubfolder}
	f.Fuzz(func(t *testing.T, base, torrentName string, layout uint8, name1, name2 string) {
		for _, d := range []fsops.PathDialect{fsops.SlashPaths, fsops.WindowsPaths, fsops.HostPaths} {
			if !d.IsAbs(base) {
				continue
			}
			if plan, err := hardlinktree.BuildSingleFilePlan(d, base, name1, "src"); err == nil {
				target := plan.Files[0].TargetPath
				requireStrictlyInside(t, d, base, target)
				if want := d.Join(base, d.FromSlash(name1)); target != want {
					t.Fatalf("single file plan of %q in %q targets %q, not %q", name1, base, target, want)
				}
				for part := range strings.SplitSeq(name1, "/") {
					if part == "" || part == "." || part == ".." {
						t.Fatalf("ValidateRelativePath accepts %q, which has the component %q", name1, part)
					}
				}
			}

			links := []hardlinktree.ExistingFile{{AbsPath: "src1", RelPath: name1}, {AbsPath: "src2", RelPath: name2}}
			if plan, err := hardlinktree.BuildLinkPlan(d, base, links); err == nil {
				if hardlinktree.ValidateTorrentPath(d, name1) != nil || hardlinktree.ValidateTorrentPath(d, name2) != nil {
					t.Fatalf("link plan accepts %q and %q, which ValidateTorrentPath rejects", name1, name2)
				}
				if len(plan.Files) != 2 || plan.Files[0].TargetPath > plan.Files[1].TargetPath {
					t.Fatalf("link plan of %q and %q is %+v", name1, name2, plan.Files)
				}
				sources := map[string]bool{}
				for _, fp := range plan.Files {
					requireStrictlyInside(t, d, base, fp.TargetPath)
					sources[fp.SourcePath] = true
				}
				if !sources["src1"] || !sources["src2"] {
					t.Fatalf("link plan of %q and %q lost a source: %+v", name1, name2, plan.Files)
				}
			}

			plan, err := hardlinktree.BuildPlan(d,
				[]hardlinktree.TorrentFile{{Path: name1, Size: 1}, {Path: name2, Size: 2}},
				[]hardlinktree.ExistingFile{{AbsPath: "src1", RelPath: name1, Size: 1}, {AbsPath: "src2", RelPath: name2, Size: 2}},
				layouts[int(layout)%len(layouts)], torrentName, base,
			)
			if err == nil {
				for _, fp := range plan.Files {
					if strings.TrimRight(fp.TargetPath, d.Separator()) != strings.TrimRight(d.Clean(base), d.Separator()) {
						requireStrictlyInside(t, d, base, fp.TargetPath)
					}
				}
			}
		}
	})
}

func requireStrictlyInside(t *testing.T, d fsops.PathDialect, base, target string) {
	t.Helper()
	prefix := d.Clean(base)
	if !strings.HasSuffix(prefix, d.Separator()) {
		prefix += d.Separator()
	}
	rest, ok := strings.CutPrefix(target, prefix)
	if !ok || rest == "" {
		t.Fatalf("target %q is not inside %q", target, base)
	}
	for part := range strings.SplitSeq(rest, d.Separator()) {
		if part == "" || part == "." || part == ".." {
			t.Fatalf("target %q inside %q has the component %q", target, base, part)
		}
	}
}
