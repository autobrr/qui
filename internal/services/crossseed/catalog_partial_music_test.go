// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"context"
	"crypto/sha1"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/rls"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed/gazellemusic"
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
	t.Run("pairs uncommon audio extensions (.wv, .ape), exact sidecars, and spare local scans", func(t *testing.T) {
		incoming := qbt.TorrentFiles{
			{Index: 0, Name: "OPS Album/01 - Still Water.wv", Size: 10_000},
			{Index: 1, Name: "OPS Album/02 - Quiet Sky.ape", Size: 20_000},
			{Index: 2, Name: "OPS Album/exact.cue", Size: 300},
			{Index: 3, Name: "OPS Album/cover.jpg", Size: 1500},
			{Index: 4, Name: "OPS Album/album.log", Size: 400},
		}
		existing := qbt.TorrentFiles{
			{Index: 0, Name: "RED Album/01 - Still Water.wv", Size: 10_000, Progress: 1},
			{Index: 1, Name: "RED Album/02 - Quiet Sky.ape", Size: 20_000, Progress: 1},
			{Index: 2, Name: "RED Album/exact.cue", Size: 300, Progress: 1},
			{Index: 3, Name: "RED Album/cover.jpg", Size: 500, Progress: 1},
			{Index: 4, Name: "RED Album/Booklet.pdf", Size: 300 << 20, Progress: 1},
		}
		require.Equal(t, rls.Music, catalogFileFamily(existing))
		require.True(t, gazellePlausibleContent(qbt.TorrentFiles{{Name: "01.wv", Size: 10_000}, {Name: "02.ape", Size: 20_000}}))
		pairs, err := partialMusicCatalogPairing(incoming, existing)
		require.NoError(t, err)
		require.Len(t, pairs, 3)
		require.Equal(t, "RED Album/01 - Still Water.wv", pairs[0].candidatePath)
		require.Equal(t, "RED Album/02 - Quiet Sky.ape", pairs[1].candidatePath)
		require.Equal(t, "RED Album/exact.cue", pairs[2].candidatePath)
	})

	t.Run("apply-time validation rejects audio drift or video/archive pending file", func(t *testing.T) {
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
			wantStatus  string
		}{
			{
				name: "downloaded torrent adds bonus audio track",
				targetSpecs: []partialMusicFileSpec{
					{Path: []string{"01 - One.flac"}, Size: 100_000},
					{Path: []string{"02 - Two.flac"}, Size: 100_000},
					{Path: []string{"03 - Bonus.flac"}, Size: 50_000},
				},
				wantStatus: "no_match",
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
			{
				name: "downloaded torrent introduces archive extra",
				targetSpecs: []partialMusicFileSpec{
					{Path: []string{"01 - One.flac"}, Size: 100_000},
					{Path: []string{"02 - Two.flac"}, Size: 100_000},
					{Path: []string{"scans.zip"}, Size: 500},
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
}

type partialMusicReplayConfig struct {
	mode               string
	localName          string
	targetName         string
	pieceLength        int64
	localSpecs         []partialMusicFileSpec
	targetSpecs        []partialMusicFileSpec
	siblingFiles       qbt.TorrentFiles
	skipRecheck        bool
	skipPieceBoundary  bool
	startPaused        *bool
	autoResumeBudgetMB int
	enablePartialPool  bool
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
	extra  []*qbt.Torrent
	pieces map[string][]qbt.PieceState
}

func (m *partialMusicSiblingSync) GetTorrentRefs(ctx context.Context, id int, filter qbittorrent.TorrentRefFilter) ([]*qbt.Torrent, error) {
	refs, err := m.catalogReplaySync.GetTorrentRefs(ctx, id, filter)
	if err != nil || len(filter.Hashes) > 0 {
		return refs, err
	}
	return append(refs, m.extra...), nil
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
		HasLocalFilesystemAccess: true,
		HardlinkBaseDir:          filepath.Join(temp, "links"),
		UseHardlinks:             cfg.mode == "hardlink",
		UseReflinks:              cfg.mode == "reflink",
	}
	var poolStore *models.CrossSeedStore
	if cfg.enablePartialPool {
		poolStore, instance.ID = newPartialPoolFilesystemStore(t)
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
	sync := &partialMusicSiblingSync{
		catalogReplaySync: &catalogReplaySync{renameOnlySyncManager: base, source: source, sourceBytes: sourceBytes},
		pieces:            make(map[string][]qbt.PieceState),
	}
	if len(cfg.siblingFiles) > 0 {
		siblingHash := mustParseHash(t, "9999999999999999999999999999999999999999").String()
		base.files[siblingHash] = cfg.siblingFiles
		sync.extra = []*qbt.Torrent{{
			Hash:        siblingHash,
			Name:        cfg.localName,
			SavePath:    filepath.Join(temp, "data"),
			ContentPath: filepath.Join(temp, "data", cfg.localName),
			Progress:    1,
		}}
	}
	svc.settler = idleSettler(sync)
	svc.syncManager = sync
	svc.adder = NewAdder(sync, svc.blocklistStore, svc.settler, svc.crossSeedRoutes, svc.ResumeBudgetBytes, svc.RunExternalProgram)
	svc.aligner = testAligner(sync)
	settings := models.DefaultCrossSeedAutomationSettings()
	settings.GazelleEnabled = true
	settings.OrpheusAPIKey = "test-key"
	if cfg.autoResumeBudgetMB > 0 {
		settings.AutoResumeMaxDownloadMB = cfg.autoResumeBudgetMB
	}
	settings.PooledPartialCompletionEnabled = cfg.enablePartialPool
	svc.settingsSource = fixedSettings{settings: settings}
	if cfg.enablePartialPool {
		svc.partialPool = &partialPoolCoordinator{
			automationStore: poolStore,
			syncManager:     sync,
			settings:        svc.GetAutomationSettings,
			partialPoolWake: make(chan partialPoolWake, 1),
		}
	}
	backend := &catalogReplayBackend{Backend: local.NewBackend()}
	svc.backendPool = fsops.NewPool(svc.instanceStore, backend)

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
		TorrentData:                  base64.StdEncoding.EncodeToString(targetBytes),
		TargetInstanceIDs:            []int{instance.ID},
		SearchDecision:               match.SearchDecision,
		SkipRecheck:                  cfg.skipRecheck,
		SkipPieceBoundarySafetyCheck: cfg.skipPieceBoundary,
		StartPaused:                  cfg.startPaused,
	}
	resp, applyErr := svc.CrossSeed(t.Context(), crossReq)
	return partialMusicReplayResult{
		resp:     resp,
		applyErr: applyErr,
		sync:     sync,
		backend:  backend,
		svc:      svc,
		targetV1: targetMeta.HashV1.String(),
	}
}
