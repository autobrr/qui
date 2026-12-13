// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"crypto/sha1"
	"encoding/base64"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
)

type partialMusicFileSpec struct {
	Path []string
	Size int64
}

type partialMusicTorrentDict struct {
	Announce string               `bencode:"announce"`
	Info     partialMusicInfoDict `bencode:"info"`
}

type partialMusicInfoDict struct {
	Files       []partialMusicBencodeFile `bencode:"files"`
	Name        string                    `bencode:"name"`
	PieceLength int64                     `bencode:"piece length"`
	Pieces      string                    `bencode:"pieces"`
	Source      string                    `bencode:"source"`
}

type partialMusicBencodeFile struct {
	Length int64    `bencode:"length"`
	Path   []string `bencode:"path"`
}

func makePartialMusicTorrent(t *testing.T, name, source string, pieceLength int64, specs []partialMusicFileSpec) []byte {
	t.Helper()
	var total int64
	files := make([]partialMusicBencodeFile, 0, len(specs))
	for _, s := range specs {
		total += s.Size
		files = append(files, partialMusicBencodeFile{Length: s.Size, Path: s.Path})
	}
	numPieces := int((total + pieceLength - 1) / pieceLength)
	if numPieces == 0 {
		numPieces = 1
	}
	pieces := make([]byte, 0, numPieces*20)
	for i := range numPieces {
		sum := sha1.Sum([]byte(fmt.Sprintf("%s-%d", name, i)))
		pieces = append(pieces, sum[:]...)
	}
	data, err := bencode.Marshal(partialMusicTorrentDict{
		Announce: "https://tracker.example.invalid/announce",
		Info: partialMusicInfoDict{
			Files:       files,
			Name:        name,
			PieceLength: pieceLength,
			Pieces:      string(pieces),
			Source:      source,
		},
	})
	require.NoError(t, err)
	return data
}

func gazelleFileListString(specs []partialMusicFileSpec) string {
	parts := make([]string, 0, len(specs))
	for _, s := range specs {
		parts = append(parts, fmt.Sprintf("%s{{{%d}}}", strings.Join(s.Path, "/"), s.Size))
	}
	return strings.Join(parts, "|||")
}

func TestPartialMusicCatalogPairingAndValidation(t *testing.T) {
	t.Run("apply-time validation rejects audio drift or video pending file", func(t *testing.T) {
		localSpecs := []partialMusicFileSpec{
			{Path: []string{"01 - One.flac"}, Size: 100_000},
			{Path: []string{"02 - Two.flac"}, Size: 100_000},
		}
		sourceBytes := makePartialMusicTorrent(t, "RED Album", "RED", 16384, localSpecs)
		sourceMeta, err := ParseTorrentMetadataWithInfo(sourceBytes)
		require.NoError(t, err)

		for _, tc := range []struct {
			name        string
			targetSpecs []partialMusicFileSpec
			wantErr     bool
			wantStatus  runresult.Reason
		}{
			{
				name: "downloaded torrent adds bonus audio track",
				targetSpecs: []partialMusicFileSpec{
					{Path: []string{"01 - One.flac"}, Size: 100_000},
					{Path: []string{"02 - Two.flac"}, Size: 100_000},
					{Path: []string{"03 - Bonus.flac"}, Size: 50_000},
				},
				wantStatus: runresult.NoMatch,
			},
			{
				name: "downloaded torrent introduces video extra",
				targetSpecs: []partialMusicFileSpec{
					{Path: []string{"01 - One.flac"}, Size: 100_000},
					{Path: []string{"02 - Two.flac"}, Size: 100_000},
					{Path: []string{"bonus.mkv"}, Size: 500},
				},
				wantErr: true,
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
				targetBytes := makePartialMusicTorrent(t, "OPS Album", "OPS", 16384, tc.targetSpecs)
				targetMeta, err := ParseTorrentMetadataWithInfo(targetBytes)
				require.NoError(t, err)
				targetTotal := sourceFilesTotalSize(targetMeta.Files)

				svc, base, candidate := newRenameOnlyService(t, &models.Instance{ID: 1}, sourceMeta.HashV1.String(), sourceMeta.Name, sourceMeta.Files, targetMeta.HashV1.String(), targetMeta.Files)
				source := candidate.Torrents[0]
				sourceTotal := sourceFilesTotalSize(sourceMeta.Files)
				source.Size, source.TotalSize = sourceTotal, sourceTotal
				p, err := svc.gazelleDecision(1, source, sourceMeta.Files, &gazellemusic.Match{
					Kind:      gazellemusic.MatchAudio,
					Host:      "orpheus.network",
					TorrentID: 99,
					Size:      targetTotal,
					Title:     "OPS Album",
				})
				require.NoError(t, err)
				sync := &catalogReplaySync{renameOnlySyncManager: base, source: source, sourceBytes: sourceBytes}
				useCatalogReplaySync(svc, sync)
				resp, err := svc.CrossSeed(t.Context(), &CrossSeedRequest{
					TorrentData:       base64.StdEncoding.EncodeToString(targetBytes),
					TargetInstanceIDs: []int{1},
					SearchDecision:    p,
				})
				require.False(t, sync.added)
				if tc.wantErr {
					require.Error(t, err)
					return
				}
				require.NoError(t, err)
				require.False(t, resp.Success)
				require.Len(t, resp.Results, 1)
				require.Equal(t, tc.wantStatus, resp.Results[0].Status)
			})
		}
	})

	t.Run("detects file-vs-directory pending collisions on Windows UNC save paths", func(t *testing.T) {
		uncSave := `\\server\share\music`
		pendingFileVsDir := []string{joinNormalizedPath(normalizePathForComparison(uncSave), "Album/Scans")}
		require.True(t, hasPendingCatalogCollision(pendingFileVsDir, placedTorrentFiles{
			savePath: uncSave,
			files:    qbt.TorrentFiles{{Name: "Album/Scans/booklet.jpg", Size: 500}},
		}))

		pendingDirVsFile := []string{joinNormalizedPath(normalizePathForComparison(uncSave), "Album/album.log/extra.txt")}
		require.True(t, hasPendingCatalogCollision(pendingDirVsFile, placedTorrentFiles{
			savePath: uncSave,
			files:    qbt.TorrentFiles{{Name: "Album/album.log", Size: 500}},
		}))

		require.False(t, isNormalizedPathWithin("/", "/"))
		require.True(t, siblingScopeOverlaps("/data", "/tmp/dl/other", []string{"/data/album/album.log"}))
		require.Equal(t, "/", normalizedParentDir("/data"))
		require.Empty(t, normalizedParentDir("/"))

		localFiles := qbt.TorrentFiles{
			{Index: 0, Name: "Album/01 - One.flac", Size: 100_000, Progress: 1},
			{Index: 1, Name: "Album/Booklet.pdf", Size: 50_000, Progress: 1},
		}
		exactIncoming := qbt.TorrentFiles{{Index: 0, Name: "Album/01 - One.flac", Size: 100_000}}
		renamedIncoming := qbt.TorrentFiles{{Index: 0, Name: "OPS Album/01 - One.flac", Size: 100_000}}
		hash := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
		svc, _, candidate := newRenameOnlyService(t, &models.Instance{ID: 1}, hash, "Album", localFiles, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", exactIncoming)
		tor := candidate.Torrents[0]
		tor.Size, tor.TotalSize = 150_000, 150_000
		prov, err := svc.gazelleDecision(1, tor, localFiles, &gazellemusic.Match{Kind: gazellemusic.MatchAudio, Host: "orpheus.network", TorrentID: 1, Size: 100_000, Title: "Album"})
		require.NoError(t, err)
		exactPlan, reason := svc.catalogAddPlan(candidate, nil, exactIncoming, map[string]qbt.TorrentFiles{hash: localFiles}, &CrossSeedRequest{SearchDecision: prov})
		require.Empty(t, reason)
		require.Equal(t, "exact", exactPlan.matchType)
		renamedPlan, reason := svc.catalogAddPlan(candidate, nil, renamedIncoming, map[string]qbt.TorrentFiles{hash: localFiles}, &CrossSeedRequest{SearchDecision: prov})
		require.Empty(t, reason)
		require.Equal(t, "size", renamedPlan.matchType)
	})
}

type partialMusicReplayConfig struct {
	mode                   string
	localName              string
	targetName             string
	pieceLength            int64
	localSpecs             []partialMusicFileSpec
	targetSpecs            []partialMusicFileSpec
	siblingFiles           qbt.TorrentFiles
	siblingSaveSubdir      string
	siblingContentSub      string
	siblingStaleContentSub string
	siblingOmitFiles       bool
	siblingEmptyPaths      bool
	siblingRawUpperHash    bool
	untrackedDiskFiles     []string
	symlinkDirPaths        []string
	noFilesystemAccess     bool
	lstatErr               error
	skipRecheck            bool
}

type partialMusicDiskBackend struct {
	*catalogReplayBackend
	lstatErr error
}

func (b *partialMusicDiskBackend) Lstat(ctx context.Context, p string) (*fsops.LstatInfo, error) {
	if b.lstatErr != nil {
		return nil, b.lstatErr
	}
	return b.catalogReplayBackend.Lstat(ctx, p)
}

type partialMusicReplayResult struct {
	resp     *CrossSeedResponse
	applyErr error
	sync     *partialMusicSiblingSync
	backend  *catalogReplayBackend
	svc      *Service
	targetV1 string
}

type partialMusicSiblingSync struct {
	*catalogReplaySync
	extra         []*qbt.Torrent
	freshExtra    []*qbt.Torrent
	rawKeyedFiles map[string]qbt.TorrentFiles
	pieces        map[string][]qbt.PieceState
}

func (m *partialMusicSiblingSync) GetTorrentFilesBatch(ctx context.Context, id int, hashes []string, read qbittorrent.FileListRead) (map[string]qbt.TorrentFiles, error) {
	out, err := m.catalogReplaySync.GetTorrentFilesBatch(ctx, id, hashes, read)
	if err != nil || m.rawKeyedFiles == nil {
		return out, err
	}
	maps.Copy(out, m.rawKeyedFiles)
	return out, nil
}

func (m *partialMusicSiblingSync) GetTorrentRefs(ctx context.Context, id int, filter qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error) {
	refs, err := m.catalogReplaySync.GetTorrentRefs(ctx, id, filter)
	if err != nil || len(filter.Hashes) > 0 {
		return refs, err
	}
	return append(refs, m.extra...), nil
}

func (m *partialMusicSiblingSync) GetTorrentRefsFresh(ctx context.Context, id int, filter qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error) {
	if m.freshExtra == nil {
		return m.GetTorrentRefs(ctx, id, filter)
	}
	refs, err := m.catalogReplaySync.GetTorrentRefs(ctx, id, filter)
	if err != nil || len(filter.Hashes) > 0 {
		return refs, err
	}
	return append(refs, m.freshExtra...), nil
}

func (m *partialMusicSiblingSync) GetTorrentPieceStates(_ context.Context, _ int, hash string) ([]qbt.PieceState, error) {
	return m.pieces[hash], nil
}

func runPartialMusicSearchToApply(t *testing.T, cfg partialMusicReplayConfig) partialMusicReplayResult {
	t.Helper()
	temp := t.TempDir()
	pieceLength := cfg.pieceLength
	if pieceLength == 0 {
		pieceLength = 16384
	}
	sourceBytes := makePartialMusicTorrent(t, cfg.localName, "RED", pieceLength, cfg.localSpecs)
	targetBytes := makePartialMusicTorrent(t, cfg.targetName, "OPS", pieceLength, cfg.targetSpecs)
	sourceMeta, err := ParseTorrentMetadataWithInfo(sourceBytes)
	require.NoError(t, err)
	targetMeta, err := ParseTorrentMetadataWithInfo(targetBytes)
	require.NoError(t, err)
	sourceTotal := sourceFilesTotalSize(sourceMeta.Files)
	targetTotal := sourceFilesTotalSize(targetMeta.Files)

	instance := &models.Instance{
		ID:                       1,
		Name:                     "music",
		HasLocalFilesystemAccess: !cfg.noFilesystemAccess,
		HardlinkBaseDir:          filepath.Join(temp, "links"),
		UseHardlinks:             cfg.mode == "hardlink",
		UseReflinks:              cfg.mode == "reflink",
	}
	svc, base, candidate := newRenameOnlyService(t, instance, sourceMeta.HashV1.String(), sourceMeta.Name, sourceMeta.Files, targetMeta.HashV1.String(), targetMeta.Files)
	source := candidate.Torrents[0]
	source.Size, source.TotalSize = sourceTotal, sourceTotal
	source.Tracker = "https://flacsfor.me/announce"
	source.ContentPath = filepath.Join(temp, "data", filepath.FromSlash(sourceMeta.Files[0].Name))
	base.props[sourceMeta.HashV1.String()].SavePath = filepath.Join(temp, "data")
	for _, f := range sourceMeta.Files {
		full := filepath.Join(temp, "data", filepath.FromSlash(f.Name))
		require.NoError(t, os.MkdirAll(filepath.Dir(full), 0o755))
		require.NoError(t, os.WriteFile(full, []byte("audio-data"), 0o600))
	}
	for _, rel := range cfg.untrackedDiskFiles {
		full := filepath.Join(temp, "data", filepath.FromSlash(rel))
		require.NoError(t, os.MkdirAll(filepath.Dir(full), 0o755))
		require.NoError(t, os.WriteFile(full, []byte("untracked"), 0o600))
	}
	for _, rel := range cfg.symlinkDirPaths {
		outside := filepath.Join(temp, "outside-target")
		require.NoError(t, os.MkdirAll(outside, 0o755))
		link := filepath.Join(temp, "data", filepath.FromSlash(rel))
		require.NoError(t, os.MkdirAll(filepath.Dir(link), 0o755))
		err := os.Symlink(outside, link)
		if runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(1314)) {
			t.Skipf("symlink creation requires privilege on Windows: %v", err)
		}
		require.NoError(t, err)
	}
	sync := &partialMusicSiblingSync{
		catalogReplaySync: &catalogReplaySync{renameOnlySyncManager: base, source: source, sourceBytes: sourceBytes},
		pieces:            make(map[string][]qbt.PieceState),
	}
	if len(cfg.siblingFiles) > 0 || cfg.siblingOmitFiles || cfg.siblingEmptyPaths {
		siblingHash := mustParseHash(t, "9999999999999999999999999999999999999999").String()
		if cfg.siblingRawUpperHash {
			siblingHash = "999999999999999999999999999999999999AABB"
			sync.rawKeyedFiles = map[string]qbt.TorrentFiles{siblingHash: cfg.siblingFiles}
		} else if !cfg.siblingOmitFiles {
			base.files[siblingHash] = cfg.siblingFiles
		}
		siblingSave := filepath.Join(temp, "data")
		if cfg.siblingSaveSubdir != "" {
			siblingSave = filepath.Join(siblingSave, filepath.FromSlash(cfg.siblingSaveSubdir))
		}
		siblingContent := filepath.Join(temp, "data", cfg.localName)
		if cfg.siblingContentSub != "" {
			siblingContent = filepath.Join(temp, "data", filepath.FromSlash(cfg.siblingContentSub))
		}
		if cfg.siblingEmptyPaths {
			siblingSave, siblingContent = "", ""
		}
		sibling := &qbt.Torrent{
			Hash:        siblingHash,
			Name:        cfg.localName,
			SavePath:    siblingSave,
			ContentPath: siblingContent,
			Progress:    1,
		}
		if cfg.siblingStaleContentSub != "" {
			stale := *sibling
			stale.ContentPath = filepath.Join(temp, "data", filepath.FromSlash(cfg.siblingStaleContentSub))
			sync.extra = []*qbt.Torrent{&stale}
			sync.freshExtra = []*qbt.Torrent{sibling}
		} else {
			sync.extra = []*qbt.Torrent{sibling}
		}
	}
	svc.settler = idleSettler(sync)
	svc.syncManager = sync
	svc.adder = NewAdder(sync, svc.blocklistStore, svc.settler, svc.crossSeedRoutes, svc.ResumeBudgetBytes, svc.RunExternalProgram)
	svc.aligner = testAligner(sync)
	settings := models.DefaultCrossSeedAutomationSettings()
	settings.GazelleEnabled = true
	settings.OrpheusAPIKey = "test-key"
	svc.settingsSource = fixedSettings{settings: settings}
	backend := &catalogReplayBackend{Backend: local.NewBackend()}
	svc.backendPool = fsops.NewPool(svc.instanceStore, &partialMusicDiskBackend{catalogReplayBackend: backend, lstatErr: cfg.lstatErr})

	fileList := gazelleFileListString(cfg.targetSpecs)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		switch q.Get("action") {
		case "torrent":
			if q.Get("hash") != "" {
				_, _ = w.Write([]byte(`{"status":"failure","error":"bad hash parameter"}`))
				return
			}
			_, _ = fmt.Fprintf(w, `{"status":"success","response":{"group":{"id":5,"name":%q},"torrent":{"id":77,"size":%d,"format":"FLAC","filePath":%q,"fileList":%q}}}`, cfg.targetName, targetTotal, cfg.targetName, fileList)
		case "browse":
			_, _ = fmt.Fprintf(w, `{"status":"success","response":{"results":[{"groupId":5,"groupName":%q,"torrents":[{"torrentId":77,"size":%d,"format":"FLAC","fileCount":%d}]}]}}`, cfg.targetName, targetTotal, len(cfg.targetSpecs))
		case "download":
			_, _ = w.Write(targetBytes)
		}
	}))
	t.Cleanup(server.Close)
	svc.gazelleRoute = fakeGazelleRoute(server.URL, http.DefaultTransport)
	prevFind := findGazelleMatch
	findGazelleMatch = gazellemusic.FindMatch
	t.Cleanup(func() { findGazelleMatch = prevFind })

	searchResp, err := svc.SearchTorrentMatches(t.Context(), instance.ID, mustParseHash(t, source.Hash), TorrentSearchOptions{})
	require.NoError(t, err)
	require.Len(t, searchResp.Results, 1)
	match := searchResp.Results[0]
	require.Equal(t, "gazelle:size", match.MatchReason)
	require.Equal(t, gazellemusic.MatchAudio, match.SearchDecision.Catalog.Kind)

	crossReq := &CrossSeedRequest{
		TorrentData:       base64.StdEncoding.EncodeToString(targetBytes),
		TargetInstanceIDs: []int{instance.ID},
		SearchDecision:    match.SearchDecision,
		SkipRecheck:       cfg.skipRecheck,
	}
	resp, applyErr := svc.CrossSeed(withRecheckReporting(t.Context()), crossReq)
	return partialMusicReplayResult{
		resp:     resp,
		applyErr: applyErr,
		sync:     sync,
		backend:  backend,
		svc:      svc,
		targetV1: targetMeta.HashV1.String(),
	}
}
