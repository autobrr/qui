// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package orphanscan

import (
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"

	"github.com/autobrr/qui/internal/fsops"
)

func FuzzWithinScanRootIgnoresLetterCase(f *testing.F) {
	for _, seed := range [][2]string{
		{"/Data/Films", "/data/films/a.mkv"},
		{"/data/films", "/DATA/FILMS/a.mkv"},
		{"/data/films", "/data/films"},
		{"/data/films", "/Data/Films"},
		{"/data/films", "/data/films2/a"},
		{"/data/films", "/data/other/a"},
		{"/", "/a"},
		{`C:\Films`, `c:\films\a.mkv`},
		{`c:\films`, `C:\FILMS`},
		{`\\NAS\Media`, `\\nas\media\a`},
		{`\\nas\media`, `\\nas\films\a`},
	} {
		f.Add(seed[0], seed[1])
	}
	f.Fuzz(func(t *testing.T, root, target string) {
		if !isASCIIOnly(root + target) {
			t.Skip()
		}
		for _, dialect := range fuzzedDialects {
			d := dialect.d
			inside := withinScanRoot(d, root, target) == nil
			for _, r := range []string{root, strings.ToUpper(root), strings.ToLower(root)} {
				for _, tg := range []string{target, strings.ToUpper(target), strings.ToLower(target)} {
					if got := withinScanRoot(d, r, tg) == nil; got != inside {
						t.Fatalf("%s: %q inside %q is %t, and %q inside %q is %t", dialect.name, target, root, inside, tg, r, got)
					}
				}
			}
		}
	})
}

func FuzzOutermostDiscUnitPicksTheOutermostDiscRoot(f *testing.F) {
	for _, seed := range []struct {
		unit  string
		mask  uint16
		extra string
	}{
		{"/data/Movie/BDMV/extra/a", 0b0110, ""},
		{"/data/Movie/BDMV/extra/a", 0b1110, ""},
		{"/data/Movie/BDMV/extra/a", 0b1100, "/data/Movie"},
		{"/data/Movie/a", 0, "/data/Movie/a"},
		{"/data/Movie/a", 0, "/data/Mov"},
		{`C:\Films\Movie\Disc2\VIDEO_TS\a`, 0b0110, ""},
		{`\\nas\media\Movie\BDMV\a`, 0b11110, ""},
		{"/data", 1, "/"},
	} {
		f.Add(seed.unit, seed.mask, seed.extra)
	}
	f.Fuzz(func(t *testing.T, unitPath string, mask uint16, extra string) {
		for _, dialect := range fuzzedDialects {
			d, sep := dialect.d, dialect.d.Separator()
			unit := fsops.CleanPath(d, unitPath)
			discRoots := map[string]string{}
			i := 0
			for at := range len(unit) {
				if !strings.HasPrefix(unit[at:], sep) || at == 0 {
					continue
				}
				if mask&(1<<(i%16)) != 0 {
					discRoots[unit[:at]] = "disc " + unit[:at]
				}
				i++
			}
			if extra != "" {
				discRoots[fsops.CleanPath(d, extra)] = "extra"
			}
			want, shortest := "", -1
			for dir, discUnit := range discRoots {
				if dir != "" && strings.HasPrefix(unit, dir+sep) && (shortest < 0 || len(dir) < shortest) {
					want, shortest = discUnit, len(dir)
				}
			}
			got, ok := outermostDiscUnit(d, unit, discRoots)
			if got != want || ok != (want != "") {
				t.Fatalf("%s: %q among %q folds into %q (%t), want %q", dialect.name, unit, discRoots, got, ok, want)
			}
		}
	})
}

func torrentFilesFrom(names string) qbt.TorrentFiles {
	var files qbt.TorrentFiles
	for name := range strings.SplitSeq(names, "|") {
		if len(files) == 6 {
			break
		}
		plain := name != ""
		for seg := range strings.SplitSeq(name, "/") {
			plain = plain && isPlainName(seg)
		}
		if plain {
			files = append(files, qbt.TorrentFile{Name: name, Size: 1})
		}
	}
	return files
}

func sharedRootFolder(files qbt.TorrentFiles) string {
	root := ""
	for i, f := range files {
		first, _, nested := strings.Cut(f.Name, "/")
		if !nested || (i > 0 && first != root) {
			return ""
		}
		root = first
	}
	return root
}

func namesAStream(d fsops.PathDialect, path string) bool {
	if d != fsops.WindowsPaths {
		return false
	}
	if len(path) >= 2 && path[1] == ':' {
		path = path[2:]
	}
	return strings.Contains(path, ":")
}

func FuzzActualSavePathFromContentPathFindsTheSavePath(f *testing.F) {
	for _, seed := range [][2]string{
		{"/data/films", "a.mkv|b.nfo"},
		{"/data/films", "a.mkv|Sub/b.srt"},
		{"/data/films", "Movie/a.mkv|Movie/b.nfo"},
		{"/data/films", "Movie/a.mkv|Other/b.nfo"},
		{"/data/films", "a.mkv"},
		{"/data/films", "Show/e1.mkv"},
		{"/data/films", "Movie/Movie/a.mkv|Movie/b.nfo"},
		{"/films", "a.mkv|b.mkv"},
		{"/films", "Movie/a.mkv|Movie/b.mkv"},
		{"/data/Movie", "Movie/Movie"},
		{`C:\Films`, "a.mkv|b.nfo"},
		{`C:\Films`, "Movie/a.mkv|Movie/b.nfo"},
		{`D:\Movie`, "Movie/Movie"},
		{`\\nas\media\films`, "Movie/a.mkv|Movie/b.nfo"},
		{`\\nas\media\films`, "a.mkv|b.nfo"},
		{`\\nas\media\films`, "a.mkv"},
		{"/", "Movie/a.mkv|Movie/b.mkv"},
		{`0:\:`, "0"},
	} {
		f.Add(seed[0], seed[1])
	}
	f.Fuzz(func(t *testing.T, savePathIn, names string) {
		files := torrentFilesFrom(names)
		if len(files) == 0 {
			t.Skip()
		}
		for _, dialect := range fuzzedDialects {
			d := dialect.d
			savePath := d.Clean(savePathIn)
			if !holdsChildren(d, savePath) || d.Dir(savePath) == savePath || namesAStream(d, savePath) {
				continue
			}
			var contentPath string
			switch root := sharedRootFolder(files); {
			case len(files) == 1:
				contentPath = d.Join(savePath, d.FromSlash(files[0].Name))
			case root != "":
				contentPath = d.Join(savePath, root)
			default:
				contentPath = savePath
			}
			for _, reported := range []string{savePath, "", d.Join(savePath, "incomplete")} {
				got := actualSavePathFromContentPath(d, reported, contentPath, files)
				if got != savePath {
					t.Fatalf("%s: files %q saved in %q with the content path %q and the reported save path %q give %q", dialect.name, names, savePath, contentPath, reported, got)
				}
			}
		}
	})
}
