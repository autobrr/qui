// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/testdb"
)

func TestCreatorSourceSnapshotIgnoresFilesOutsideTorrent(t *testing.T) {
	dir := t.TempDir()
	rel := filepath.Join("extras", "note.txt")
	require.NoError(t, os.Mkdir(filepath.Join(dir, "extras"), 0o700))
	for _, name := range []string{"feature.mkv", "existing.torrent", rel} {
		require.NoError(t, os.WriteFile(filepath.Join(dir, name), []byte("original"), 0o600))
	}
	p := CreatorParams{
		SourcePath:      dir,
		ExcludePatterns: []string{"**/EXTRAS/**"},
	}
	before, err := readCreatorContent(t.Context(), p)
	require.NoError(t, err)
	require.Len(t, before.files, 1)
	require.Equal(t, "feature.mkv", before.files[0].path)
	for _, name := range []string{"existing.torrent", rel} {
		require.NoError(t, os.WriteFile(filepath.Join(dir, name), []byte("changed length"), 0o600))
	}
	after, err := readCreatorContent(t.Context(), p)
	require.NoError(t, err)
	require.True(t, before.sameFiles(after))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "feature.mkv"), []byte("changed length"), 0o600))
	after, err = readCreatorContent(t.Context(), p)
	require.NoError(t, err)
	require.False(t, before.sameFiles(after))

	t.Run("broken symlink", func(t *testing.T) {
		testutil.SymlinkOrSkip(t, filepath.Join(dir, "missing.mkv"), filepath.Join(dir, "broken.mkv"))
		latest, err := readCreatorContent(t.Context(), p)
		require.NoError(t, err)
		require.True(t, after.sameFiles(latest))
		require.False(t, latest.canReuse)
	})
}

func TestCreatorSourceSnapshotRejectsExcludedDirectorySymlink(t *testing.T) {
	parent := t.TempDir()
	dir := filepath.Join(parent, "source")
	extras := filepath.Join(parent, "extras")
	require.NoError(t, os.Mkdir(dir, 0o700))
	require.NoError(t, os.Mkdir(extras, 0o700))
	for _, name := range []string{"0.mkv", "z.mkv"} {
		require.NoError(t, os.WriteFile(filepath.Join(dir, name), []byte(name), 0o600))
	}

	for _, tc := range []struct{ name, target string }{
		{"absolute target", extras},
		{"relative target with missing parent segment", filepath.FromSlash("../old/../extras")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			link := filepath.Join(dir, "a-link")
			testutil.SymlinkOrSkip(t, tc.target, link)
			t.Cleanup(func() { require.NoError(t, os.Remove(link)) })
			p := CreatorParams{SourcePath: dir}
			content, err := readCreatorContent(t.Context(), p)
			require.NoError(t, err)
			require.Len(t, content.files, 2)

			p.ExcludePatterns = []string{"**/a-link/**"}
			_, err = readCreatorContent(t.Context(), p)
			require.ErrorContains(t, err, "cannot exclude directory symlink")
		})
	}
}

func TestCreatorCandidateTorrent(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("candidate"), 0o600))
	root, err := os.Stat(source)
	require.NoError(t, err)

	otherDir := filepath.Join(dir, "other")
	require.NoError(t, os.Mkdir(otherDir, 0o700))
	alias := filepath.Join(otherDir, "linked-alias.mkv")
	sameNameAlias := filepath.Join(otherDir, "feature.mkv")
	copyDir := filepath.Join(dir, "copy")
	require.NoError(t, os.Mkdir(copyDir, 0o700))
	separateCopy := filepath.Join(copyDir, "feature.mkv")
	require.NoError(t, os.WriteFile(separateCopy, []byte("candidate"), 0o600))
	caseVariant := filepath.Join(dir, "Feature.mkv")
	staleCompletion := root.ModTime().Add(-time.Hour).Unix()

	noMeta := false
	hasMeta := true
	type candidateCase struct {
		name           string
		torrent        *qbt.Torrent
		overrideName   string
		hardlink       bool
		aliasStat      func(string) (os.FileInfo, error)
		wantSameSource bool
		wantOK         bool
	}
	cases := []candidateCase{
		{
			name:           "same content path",
			torrent:        &qbt.Torrent{Name: "display-renamed", ContentPath: source, Progress: 1, TotalSize: 9, HasMetadata: &hasMeta},
			wantSameSource: true, wantOK: true,
		},
		{
			name:           "stale same content path rejected",
			torrent:        &qbt.Torrent{Name: "feature.mkv", ContentPath: source, Progress: 1, TotalSize: 9, CompletionOn: staleCompletion},
			wantSameSource: true, wantOK: false,
		},
		{
			name:           "case variant of the same file",
			torrent:        &qbt.Torrent{Name: "display-renamed", ContentPath: caseVariant, Progress: 1, TotalSize: 9},
			aliasStat:      func(string) (os.FileInfo, error) { return root, nil },
			wantSameSource: true, wantOK: true,
		},
		{
			name:      "case variant of a different file",
			torrent:   &qbt.Torrent{Name: "display-renamed", ContentPath: caseVariant, Progress: 1, TotalSize: 9},
			aliasStat: func(string) (os.FileInfo, error) { return os.Stat(separateCopy) },
			wantOK:    true,
		},
		{
			name:    "different content path matching basename",
			torrent: &qbt.Torrent{Name: "display-renamed", ContentPath: separateCopy, Progress: 1, TotalSize: 9, CompletionOn: staleCompletion},
			wantOK:  true,
		},
		{
			name:    "different content path matching torrent name",
			torrent: &qbt.Torrent{Name: "feature.mkv", ContentPath: otherDir, Progress: 1, Size: 9},
			wantOK:  true,
		},
		{
			name:         "different content path matching override name",
			torrent:      &qbt.Torrent{Name: "custom.mkv", ContentPath: filepath.Join(otherDir, "custom.mkv"), Progress: 1, TotalSize: 9},
			overrideName: "custom.mkv",
			wantOK:       true,
		},
		{
			name:    "save path alone does not match when content path differs",
			torrent: &qbt.Torrent{Name: "other.mkv", SavePath: dir, ContentPath: filepath.Join(dir, "other.mkv"), Progress: 1, TotalSize: 9},
		},
		{
			name:    "relative content path rejected",
			torrent: &qbt.Torrent{Name: "feature.mkv", ContentPath: "feature.mkv", Progress: 1, TotalSize: 9},
		},
		{
			name:    "incomplete rejected",
			torrent: &qbt.Torrent{Name: "feature.mkv", ContentPath: source, Progress: 0.9, TotalSize: 9},
		},
		{
			name:    "remaining bytes rejected",
			torrent: &qbt.Torrent{Name: "feature.mkv", ContentPath: source, Progress: 1, AmountLeft: 1, TotalSize: 9},
		},
		{
			name:    "selected bytes below total rejected",
			torrent: &qbt.Torrent{Name: "feature.mkv", ContentPath: source, Progress: 1, Size: 5, TotalSize: 9},
		},
		{
			name:    "completed bytes below total rejected",
			torrent: &qbt.Torrent{Name: "feature.mkv", ContentPath: source, Progress: 1, Completed: 5, TotalSize: 9},
		},
		{
			name:    "missing metadata rejected",
			torrent: &qbt.Torrent{Name: "feature.mkv", ContentPath: source, Progress: 1, TotalSize: 9, HasMetadata: &noMeta},
		},
		{
			name:    "mismatched size rejected",
			torrent: &qbt.Torrent{Name: "feature.mkv", ContentPath: source, Progress: 1, TotalSize: 10},
		},
		{
			name:           "hardlinked alias with different basename",
			torrent:        &qbt.Torrent{Name: "linked-alias.mkv", ContentPath: alias, Progress: 1, TotalSize: 9},
			hardlink:       true,
			wantSameSource: true, wantOK: true,
		},
		{
			name:           "stale hardlinked alias with same basename rejected",
			torrent:        &qbt.Torrent{Name: "feature.mkv", ContentPath: sameNameAlias, Progress: 1, TotalSize: 9, CompletionOn: staleCompletion},
			hardlink:       true,
			wantSameSource: true, wantOK: false,
		},
		{
			name:           "stale candidate rejected on inconclusive alias stat",
			torrent:        &qbt.Torrent{Name: "feature.mkv", ContentPath: separateCopy, Progress: 1, TotalSize: 9, CompletionOn: staleCompletion},
			aliasStat:      func(string) (os.FileInfo, error) { return nil, os.ErrPermission },
			wantSameSource: true, wantOK: false,
		},
	}
	content := creatorContent{root: root, latest: root.ModTime()}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if tc.hardlink {
				if err := os.Link(source, tc.torrent.ContentPath); err != nil {
					if errors.Is(err, errors.ErrUnsupported) || errors.Is(err, os.ErrPermission) {
						t.Skipf("hardlinks not supported: %v", err)
					}
					require.NoError(t, err)
				}
			}
			c := torrentCreator{aliasStat: os.Stat}
			if tc.aliasStat != nil {
				c.aliasStat = tc.aliasStat
			}
			sameSource, ok := c.candidateTorrent(t.Context(), tc.torrent, filepath.Clean(source), "feature.mkv", tc.overrideName, 9, content)
			require.Equal(t, tc.wantOK, ok)
			require.Equal(t, tc.wantSameSource, sameSource)
		})
	}

	t.Run("stale directory candidate rejected on inconclusive child stat", func(t *testing.T) {
		srcDir := filepath.Join(dir, "release")
		require.NoError(t, os.Mkdir(srcDir, 0o700))
		require.NoError(t, os.WriteFile(filepath.Join(srcDir, "feature.mkv"), []byte("candidate"), 0o600))
		dirContent, err := readCreatorContent(t.Context(), CreatorParams{SourcePath: srcDir})
		require.NoError(t, err)

		candidate := &qbt.Torrent{Name: "release", ContentPath: filepath.Join(srcDir, "feature.mkv"), Progress: 1, TotalSize: 9, CompletionOn: staleCompletion}
		creator := torrentCreator{aliasStat: os.Stat}
		same, ok := creator.candidateTorrent(t.Context(), candidate, srcDir, "release", "", 9, dirContent)
		require.True(t, same)
		require.False(t, ok)

		candDir := filepath.Join(copyDir, "release")
		require.NoError(t, os.Mkdir(candDir, 0o700))
		candFile := filepath.Join(candDir, "feature.mkv")
		require.NoError(t, os.WriteFile(candFile, []byte("candidate"), 0o600))

		c := torrentCreator{aliasStat: func(path string) (os.FileInfo, error) {
			if path == candFile {
				return nil, os.ErrPermission
			}
			return os.Stat(path)
		}}
		torrent := &qbt.Torrent{Name: "release", ContentPath: candDir, Progress: 1, TotalSize: 9, CompletionOn: staleCompletion}
		sameSource, ok := c.candidateTorrent(t.Context(), torrent, srcDir, "release", "", 9, dirContent)
		require.False(t, ok)
		require.True(t, sameSource)
	})
}

func TestCreatorReuseUsesHealthyPeerWhileAliasProbeIsBlocked(t *testing.T) {
	dir := t.TempDir()
	payload := []byte("candidate")
	const pieceSize = 64 << 10
	seed := func(name string) *qbtstub.Server {
		content := filepath.Join(dir, name)
		require.NoError(t, os.Mkdir(content, 0o700))
		require.NoError(t, os.WriteFile(filepath.Join(content, "feature.mkv"), payload, 0o600))
		stub := qbtstub.New(t, dir)
		stub.WebAPIVersion = "2.10.4"
		data, _ := qbtstub.NewContentTorrent(t, name, pieceSize, qbtstub.ContentFile{Path: "feature.mkv", Data: payload})
		stub.Seed(data, dir)
		return stub
	}
	blocked := seed("other-release")
	healthy := seed("source-release")
	db := testdb.NewMigratedSQLite(t, "creator-blocked-alias")
	store, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	local, startSeeding := true, false
	selected, err := store.Create(t.Context(), "blocked", blocked.URL, "user", "pass", nil, nil, false, &local)
	require.NoError(t, err)
	_, err = store.Create(t.Context(), "healthy", healthy.URL, "user", "pass", nil, nil, false, &local)
	require.NoError(t, err)
	pool, err := NewClientPool(store, models.NewInstanceErrorStore(db), 0)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	sm := NewSyncManager(pool, nil)

	entered := make(chan string, 1)
	release, done := make(chan struct{}), make(chan struct{})
	sm.torrentCreator.aliasStat = func(path string) (os.FileInfo, error) {
		entered <- path
		<-release
		return nil, os.ErrNotExist
	}
	source := filepath.Join(dir, "source-release")
	job := &localCreation{instanceID: selected.ID, allowInstance: func(int) bool { return true }, params: CreatorParams{
		TorrentCreationParams: qbt.TorrentCreationParams{SourcePath: source, PieceSize: pieceSize, StartSeeding: &startSeeding},
	}}
	var artifacts []CreatorArtifact
	go func() {
		defer close(done)
		artifacts, _, _, err = sm.createLocalTorrent(t.Context(), job)
	}()
	t.Cleanup(func() {
		close(release)
		<-done
	})
	select {
	case path := <-entered:
		require.Equal(t, filepath.Join(dir, "other-release"), path)
	case <-time.After(5 * time.Second):
		t.Fatal("creator did not probe the differently named content path")
	}
	select {
	case <-done:
		require.NoError(t, err)
		require.Len(t, artifacts, 1)
		require.True(t, artifacts[0].Reused)
	case <-time.After(5 * time.Second):
		t.Fatal("blocked alias probe stalled creation")
	}
}

func TestCreatorReuseRejectsSwappedLiveFilePaths(t *testing.T) {
	dir := t.TempDir()
	const name, pieceSize = "source-release", 64 << 10
	source := filepath.Join(dir, name)
	first := qbtstub.ContentFile{Path: "extras/first.mkv", Data: []byte("first payload!")}
	second := qbtstub.ContentFile{Path: "extras/second.mkv", Data: []byte("other payload!")}
	firstPath, secondPath := filepath.Join(source, filepath.FromSlash(first.Path)), filepath.Join(source, filepath.FromSlash(second.Path))
	require.NoError(t, os.MkdirAll(filepath.Dir(firstPath), 0o700))
	require.NoError(t, os.WriteFile(firstPath, first.Data, 0o600))
	require.NoError(t, os.WriteFile(secondPath, second.Data, 0o600))
	stub := qbtstub.New(t, dir)
	stub.WebAPIVersion = "2.10.4"
	stub.FilesOutOfOrder = true
	data, _ := qbtstub.NewContentTorrent(t, name, pieceSize, first, second)
	hash := stub.Seed(data, dir)
	db := testdb.NewMigratedSQLite(t, "creator-live-layout")
	store, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	local, startSeeding := true, false
	instance, err := store.Create(t.Context(), "source", stub.URL, "user", "pass", nil, nil, false, &local)
	require.NoError(t, err)
	pool, err := NewClientPool(store, models.NewInstanceErrorStore(db), 0)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	sm := NewSyncManager(pool, nil)
	fm := &stubFilesManager{cached: make(map[string]qbt.TorrentFiles)}
	sm.SetFilesManager(fm)
	create := func() (CreatorArtifact, metainfo.Info) {
		t.Helper()
		artifacts, files, _, err := sm.createLocalTorrent(t.Context(), &localCreation{instanceID: instance.ID, params: CreatorParams{
			TorrentCreationParams: qbt.TorrentCreationParams{SourcePath: source, PieceSize: pieceSize, StartSeeding: &startSeeding},
		}})
		require.NoError(t, err)
		require.Len(t, artifacts, 1)
		mi, err := metainfo.Load(bytes.NewReader(files[0]))
		require.NoError(t, err)
		info, err := mi.UnmarshalInfo()
		require.NoError(t, err)
		return artifacts[0], info
	}
	artifact, original := create()
	require.True(t, artifact.Reused)
	require.Empty(t, fm.cacheCalls, "reuse discovery must avoid synchronous cache writes")

	temp := filepath.Join(filepath.Dir(firstPath), "swap.mkv")
	require.NoError(t, os.Rename(firstPath, temp))
	require.NoError(t, os.Rename(secondPath, firstPath))
	require.NoError(t, os.Rename(temp, secondPath))
	stub.Edit(hash, func(torrent *qbtstub.Torrent) {
		torrent.Files[0], torrent.Files[1] = torrent.Files[1], torrent.Files[0]
	})
	artifact, swapped := create()
	require.False(t, artifact.Reused)
	require.NotEqual(t, original.Pieces, swapped.Pieces)
}

type creatorTestExportBody struct {
	*bytes.Reader
	closed bool
}

func (b *creatorTestExportBody) Close() error {
	b.closed = true
	return nil
}

func TestCreatorExportLimitsOnlyDiscoveryReads(t *testing.T) {
	payload := make([]byte, maxCreatorTorrentSize+4096)
	body := &creatorTestExportBody{Reader: bytes.NewReader(nil)}
	cfg := qbt.Config{Host: "http://qbt.example.invalid", APIKey: "test-key"}
	client := qbt.NewClient(cfg)
	client.GetHTTPClient().Transport = peerSyncTestTransport(func(req *http.Request) (*http.Response, error) {
		require.Equal(t, "Bearer test-key", req.Header.Get("Authorization"))
		body.Reset(payload)
		body.closed = false
		return &http.Response{StatusCode: http.StatusOK, ContentLength: -1, Body: body, Request: req}, nil
	})
	discoveryClient := newCreatorExportClient(cfg, client.GetHTTPClient())
	hash := "abcdef0123456789abcdef0123456789abcdef01"
	data, err := discoveryClient.ExportTorrentCtx(t.Context(), hash)
	require.NoError(t, err)
	require.Len(t, data, maxCreatorTorrentSize+1)
	require.Equal(t, 4095, body.Len(), "draining must not read past the limit")
	require.True(t, body.closed)

	data, err = client.ExportTorrentCtx(t.Context(), hash)
	require.NoError(t, err)
	require.Len(t, data, len(payload))
}

func TestCreatorReuseCancelsPromptlyWithHangingPeer(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "feature.mkv")
	require.NoError(t, os.WriteFile(source, []byte("cancel-check"), 0o600))
	content, err := readCreatorContent(t.Context(), CreatorParams{SourcePath: source})
	require.NoError(t, err)

	db := testdb.NewMigratedSQLite(t, "creator-cancel")
	store, err := models.NewInstanceStore(db, []byte("01234567890123456789012345678901"))
	require.NoError(t, err)
	local := true

	entered := make(chan struct{})
	markEntered := sync.OnceFunc(func() { close(entered) })
	stop := make(chan struct{})
	done := make(chan struct{})
	hanging := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		markEntered()
		select {
		case <-r.Context().Done():
		case <-stop:
		}
	}))
	t.Cleanup(func() {
		close(stop)
		hanging.CloseClientConnections()
		hanging.Close()
	})

	inst, err := store.Create(t.Context(), "hanging", hanging.URL, "user", "pass", nil, nil, false, &local)
	require.NoError(t, err)

	pool, err := NewClientPool(store, nil, 0)
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	sm := NewSyncManager(pool, nil)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	var reusable map[uint]metainfo.Info
	go func() {
		defer close(done)
		reusable = sm.creatorReuse(ctx, inst.ID, func(int) bool { return true }, CreatorParams{
			SourcePath: source,
		}, content)
	}()

	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("hanging peer was never contacted")
	}
	cancel()

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("creatorReuse did not cancel promptly when job context was canceled")
	}
	require.Nil(t, reusable)
}
