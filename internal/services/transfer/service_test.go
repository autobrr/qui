// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer_test

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha1"
	"errors"
	"io"
	"io/fs"
	"maps"
	"math"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	"github.com/stretchr/testify/require"

	"github.com/autobrr/qui/internal/database"
	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/fsops/local"
	"github.com/autobrr/qui/internal/fsops/remote"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseed"
	"github.com/autobrr/qui/internal/services/transfer"
	"github.com/autobrr/qui/internal/sshpool"
	"github.com/autobrr/qui/internal/testutil"
	"github.com/autobrr/qui/internal/testutil/qbtstub"
	"github.com/autobrr/qui/internal/testutil/sshtest"
	"github.com/autobrr/qui/internal/testutil/testdb"
	"github.com/autobrr/qui/pkg/infohash"
)

type show struct {
	data  []byte
	hash  string
	files map[string][]byte
}

const showName = "Show.S01.1080p-GRP"

func newShow(t *testing.T, name string) show {
	t.Helper()
	files := map[string][]byte{
		"Show.S01E01.mkv": bytes.Repeat([]byte(name+"-1|"), 10)[:40],
		"Show.S01E02.mkv": bytes.Repeat([]byte(name+"-2|"), 10)[:30],
	}
	data, hash := qbtstub.NewContentTorrent(t, name, 16,
		qbtstub.ContentFile{Path: "Show.S01E01.mkv", Data: files["Show.S01E01.mkv"]},
		qbtstub.ContentFile{Path: "Show.S01E02.mkv", Data: files["Show.S01E02.mkv"]})
	return show{data: data, hash: hash, files: files}
}

type disk struct {
	*local.Backend
	free            int64
	unconfirmed     bool
	noLinks         bool
	otherFilesystem bool
	damage          map[string]int64
	onWrite         func(name string)
	onStatfs        func()
	failRemove      func(name string) bool
	failOpenRoots   int
	lostAt          func(op, name string) bool
	noIdentity      string
	sameFilesystem  func(p1, p2 string) bool

	mu                   sync.Mutex
	writes               []diskWrite
	creates              map[string]int
	writers, mostWriters int
	statfsAt             []string
}

type diskWrite struct {
	name  string
	at, n int64
}

func (d *disk) log() ([]diskWrite, map[string]int) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return slices.Clone(d.writes), maps.Clone(d.creates)
}

func (d *disk) Statfs(ctx context.Context, path string) (*fsops.StatfsResult, error) {
	if d.onStatfs != nil {
		d.onStatfs()
	}
	d.mu.Lock()
	d.statfsAt = append(d.statfsAt, path)
	d.mu.Unlock()
	if d.free > 0 {
		return &fsops.StatfsResult{BytesAvailable: d.free, BytesTotal: d.free}, nil
	}
	return d.Backend.Statfs(ctx, path)
}

func (d *disk) SameFilesystem(ctx context.Context, p1, p2 string) (bool, error) {
	if d.otherFilesystem {
		return false, nil
	}
	if d.sameFilesystem != nil {
		return d.sameFilesystem(p1, p2), nil
	}
	return d.Backend.SameFilesystem(ctx, p1, p2)
}

func (d *disk) ReadDir(ctx context.Context, dir string) ([]fsops.DirEntry, error) {
	if d.lostAt != nil && d.lostAt("readdir", dir) {
		return nil, &fs.PathError{Op: "readdir", Path: dir, Err: fsops.ErrConnectionLost}
	}
	return d.Backend.ReadDir(ctx, dir)
}

func (d *disk) OpenRoot(ctx context.Context, dir string) (fsops.Root, error) {
	if d.lostAt != nil && d.lostAt("openroot", dir) {
		return nil, &fs.PathError{Op: "openroot", Path: dir, Err: fsops.ErrConnectionLost}
	}
	if d.failOpenRoots > 0 {
		d.failOpenRoots--
		return nil, &fs.PathError{Op: "openat", Path: dir, Err: fs.ErrPermission}
	}
	root, err := d.Backend.OpenRoot(ctx, dir)
	if err != nil {
		return nil, err
	}
	return &diskRoot{Root: root, d: d}, nil
}

type diskRoot struct {
	fsops.Root
	d *disk
}

type sftpFiles struct {
	*remote.Backend
	d *disk
}

func (f *sftpFiles) OpenRoot(ctx context.Context, dir string) (fsops.Root, error) {
	root, err := f.Backend.OpenRoot(ctx, dir)
	if err != nil {
		return nil, err
	}
	return &diskRoot{Root: root, d: f.d}, nil
}

func (f *sftpFiles) Lstat(ctx context.Context, p string) (*fsops.LstatInfo, error) {
	if f.d.lostAt != nil && f.d.lostAt("lstat", p) {
		return nil, &fs.PathError{Op: "lstat", Path: p, Err: fsops.ErrConnectionLost}
	}
	return f.Backend.Lstat(ctx, p)
}

func (f *sftpFiles) ReadDir(ctx context.Context, dir string) ([]fsops.DirEntry, error) {
	if f.d.lostAt != nil && f.d.lostAt("readdir", dir) {
		return nil, &fs.PathError{Op: "readdir", Path: dir, Err: fsops.ErrConnectionLost}
	}
	return f.Backend.ReadDir(ctx, dir)
}

func (f *sftpFiles) Statfs(ctx context.Context, p string) (*fsops.StatfsResult, error) {
	stat, err := f.Backend.Statfs(ctx, p)
	if err != nil && strings.Contains(err.Error(), syscall.ENOTSUP.Error()) {
		return f.d.Backend.Statfs(ctx, hostPath(p))
	}
	return stat, err
}

func hostPath(p string) string {
	if native, ok := strings.CutPrefix(p, "/"); ok && filepath.VolumeName(native) != "" {
		return filepath.FromSlash(native)
	}
	return p
}

func (r *diskRoot) Create(ctx context.Context, name string) (fsops.FileWriter, error) {
	w, err := r.Root.Create(ctx, name)
	if err != nil {
		return nil, err
	}
	r.d.mu.Lock()
	if r.d.creates == nil {
		r.d.creates = map[string]int{}
	}
	r.d.creates[name]++
	r.d.mu.Unlock()
	return r.d.opened(&diskWriter{FileWriter: w, d: r.d, name: name}), nil
}

func (r *diskRoot) Lstat(ctx context.Context, name string) (*fsops.LstatInfo, error) {
	if r.d.lostAt != nil && r.d.lostAt("lstat", name) {
		return nil, &fs.PathError{Op: "lstat", Path: name, Err: fsops.ErrConnectionLost}
	}
	return r.Root.Lstat(ctx, name)
}

func (r *diskRoot) Remove(ctx context.Context, name string) error {
	if r.d.failRemove != nil && r.d.failRemove(name) {
		return &fs.PathError{Op: "remove", Path: name, Err: fs.ErrPermission}
	}
	return r.Root.Remove(ctx, name)
}

func (r *diskRoot) OpenWrite(ctx context.Context, name string, offset int64) (fsops.FileWriter, error) {
	w, err := r.Root.OpenWrite(ctx, name, offset)
	if err != nil {
		return nil, err
	}
	dw := r.d.opened(&diskWriter{FileWriter: w, d: r.d, name: name, at: offset})
	if stream, ok := w.(fsops.StreamWriter); ok {
		return &diskStream{diskWriter: dw, stream: stream}, nil
	}
	return dw, nil
}

type diskWriter struct {
	fsops.FileWriter
	d      *disk
	name   string
	at     int64
	closed bool
}

func (d *disk) opened(w *diskWriter) *diskWriter {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.writers++
	d.mostWriters = max(d.mostWriters, d.writers)
	return w
}

func (w *diskWriter) Close() error {
	if !w.closed {
		w.closed = true
		w.d.mu.Lock()
		w.d.writers--
		w.d.mu.Unlock()
	}
	return w.FileWriter.Close()
}

func (w *diskWriter) Write(p []byte) (int, error) {
	if w.d.onWrite != nil {
		w.d.onWrite(w.name)
	}
	data := p
	for final, offset := range w.d.damage {
		if strings.HasPrefix(w.name, final+".qui-transfer-") && offset >= w.at && offset < w.at+int64(len(p)) {
			data = bytes.Clone(p)
			data[offset-w.at] ^= 0xff
		}
	}
	n, err := w.FileWriter.Write(data)
	w.d.mu.Lock()
	w.d.writes = append(w.d.writes, diskWrite{name: w.name, at: w.at, n: int64(n)})
	w.d.mu.Unlock()
	w.at += int64(n)
	return n, err
}

type diskStream struct {
	*diskWriter
	stream fsops.StreamWriter
}

func (w *diskStream) WriteFrom(r io.Reader) (int64, error) {
	if w.d.onWrite != nil {
		w.d.onWrite(w.name)
	}
	var flips []int64
	for final, offset := range w.d.damage {
		if strings.HasPrefix(w.name, final+".qui-transfer-") && offset >= w.at {
			flips = append(flips, offset)
		}
	}
	n, err := w.stream.WriteFrom(&damagedReader{r: r, at: w.at, flips: flips})
	w.d.mu.Lock()
	w.d.writes = append(w.d.writes, diskWrite{name: w.name, at: w.at, n: n})
	w.d.mu.Unlock()
	w.at += n
	return n, err
}

type damagedReader struct {
	r     io.Reader
	at    int64
	flips []int64
}

func (d *damagedReader) Read(p []byte) (int, error) {
	n, err := d.r.Read(p)
	for _, offset := range d.flips {
		if offset >= d.at && offset < d.at+int64(n) {
			p[offset-d.at] ^= 0xff
		}
	}
	d.at += int64(n)
	return n, err
}

func (d *damagedReader) Len() int { return d.r.(interface{ Len() int }).Len() }

func (w *diskWriter) Flush() (bool, error) {
	confirmed, err := w.FileWriter.Flush()
	return confirmed && !w.d.unconfirmed, err
}

type rig struct {
	t           *testing.T
	instances   *models.InstanceStore
	store       *transfer.Store
	sync        *qbittorrent.SyncManager
	pool        *qbittorrent.ClientPool
	src, dst    *qbtstub.Server
	ssh, dstSSH *sshtest.Server
	srcDir      string
	dstDir      string
	srcSide     side
	source      *models.Instance
	target      *models.Instance
	disk        *disk
	db          *database.DB
	dbPath      string
	deps        transfer.Deps
	svc         *transfer.Service
	cancel      context.CancelFunc

	clockMu sync.Mutex
	clockAt time.Time
}

func (r *rig) now() time.Time {
	r.clockMu.Lock()
	defer r.clockMu.Unlock()
	if r.clockAt.IsZero() {
		return clock
	}
	return r.clockAt
}

func (r *rig) setClock(at time.Time) {
	r.clockMu.Lock()
	defer r.clockMu.Unlock()
	r.clockAt = at
}

var clock = time.Date(2026, 11, 16, 12, 0, 0, 0, time.UTC)

type side int

const (
	overSFTP side = iota
	onDisk
	noAccess
)

func newRig(t *testing.T, options ...func(*transfer.Config)) *rig {
	t.Helper()
	return newRigOn(t, overSFTP, onDisk, options...)
}

func newRigOn(t *testing.T, source, target side, options ...func(*transfer.Config)) *rig {
	t.Helper()
	srcDir, dstDir := t.TempDir(), t.TempDir()
	dbPath := testdb.CloneMigratedSQLite(t, "transfer-service")
	r := &rig{t: t, srcDir: srcDir, dstDir: dstDir, srcSide: source, dbPath: dbPath, disk: &disk{Backend: local.NewBackend()}}
	r.src, r.dst = qbtstub.New(t, pathOn(source, srcDir)), qbtstub.New(t, pathOn(target, dstDir))
	r.dst.HashCheck = true
	r.ssh = sshtest.NewServer(t, sshtest.NewSigner(), sshtest.ExecSFTPOnly)
	r.dstSSH = sshtest.NewServer(t, sshtest.NewSigner(), sshtest.ExecSFTPOnly)
	r.db = openDB(t, dbPath)
	r.deps, r.instances, r.sync, r.pool = wire(t, r.db, r.disk, r.now)
	r.store = r.deps.Store

	r.source = r.instanceOn(source, r.ssh, "seedbox", r.src.URL)
	r.target = r.instanceOn(target, r.dstSSH, "homelab", r.dst.URL)
	for _, option := range options {
		option(&r.deps.Config)
	}
	r.start()
	return r
}

func openDB(t *testing.T, path string) *database.DB {
	t.Helper()
	db, err := database.New(path, "")
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func wire(t *testing.T, db *database.DB, d *disk, now func() time.Time) (transfer.Deps, *models.InstanceStore, *qbittorrent.SyncManager, *qbittorrent.ClientPool) {
	t.Helper()
	instances, err := models.NewInstanceStore(db, sshtest.EncryptionKey())
	require.NoError(t, err)
	clientPool, err := qbittorrent.NewClientPool(instances, models.NewInstanceErrorStore(db), time.Second)
	require.NoError(t, err)
	t.Cleanup(func() { _ = clientPool.Close() })
	syncManager := qbittorrent.NewSyncManager(clientPool, nil)
	sshPool := sshpool.NewPool(sshpool.NewDialer(instances))
	t.Cleanup(sshPool.Close)
	files := fsops.NewPoolWithRemote(instances, d, func(inst *models.Instance) fsops.Backend {
		return &sftpFiles{Backend: remote.New(sshPool, inst), d: d}
	})
	store, err := transfer.NewStore(t.Context(), db)
	require.NoError(t, err)
	crossSeedSettings, err := models.NewCrossSeedStore(db, sshtest.EncryptionKey())
	require.NoError(t, err)
	groups := crossseed.NewService(crossseed.Parts{Instances: instances, Sync: syncManager, Settings: crossSeedSettings, BackendPool: files, MetadataTransport: testutil.NoNetwork{}})
	return transfer.Deps{
		Store:     store,
		Instances: instances,
		Sync:      syncManager,
		Files:     files,
		Groups:    groups,
		Now:       now,
		Config: transfer.Config{Polls: 20, CheckPolls: 20, PollInterval: time.Millisecond, FlushBytes: 32,
			Reconnects: 20, ReconnectWait: time.Millisecond, PeerPolls: 3},
	}, instances, syncManager, clientPool
}

func (r *rig) start() {
	ctx, cancel := context.WithCancel(r.t.Context())
	r.cancel = cancel
	svc := transfer.NewService(ctx, r.deps)
	r.svc = svc
	r.t.Cleanup(func() { closeService(r.t, svc) })
}

func closeService(t *testing.T, svc *transfer.Service) {
	t.Helper()
	require.NoError(t, svc.Close(context.Background()))
}

func (r *rig) restart() {
	r.t.Helper()
	closeService(r.t, r.svc)
	store, err := transfer.NewStore(r.t.Context(), r.db)
	require.NoError(r.t, err)
	r.store, r.deps.Store = store, store
	r.start()
}

func (r *rig) sshInstance(name, url string) *models.Instance {
	r.t.Helper()
	return r.sshInstanceOn(r.ssh, name, url)
}

func (r *rig) sshInstanceOn(server *sshtest.Server, name, url string) *models.Instance {
	r.t.Helper()
	ctx := r.t.Context()
	inst, err := r.instances.Create(ctx, name, url, "", "", nil, nil, false, new(false))
	require.NoError(r.t, err)
	host, portText, err := net.SplitHostPort(server.Addr)
	require.NoError(r.t, err)
	port, err := strconv.Atoi(portText)
	require.NoError(r.t, err)
	require.NoError(r.t, r.instances.SetSSHCredentials(ctx, inst.ID, host, port, "qui", sshtest.PrivateKey("")))
	require.NoError(r.t, r.instances.SetHostKeyPin(ctx, inst.ID, host, port, server.HostKey.Marshal()))
	inst, err = r.instances.Get(ctx, inst.ID)
	require.NoError(r.t, err)
	return inst
}

func (r *rig) localInstance(name, url string) *models.Instance {
	r.t.Helper()
	inst, err := r.instances.Create(r.t.Context(), name, url, "", "", nil, nil, false, new(true))
	require.NoError(r.t, err)
	return inst
}

func (r *rig) instanceOn(where side, server *sshtest.Server, name, url string) *models.Instance {
	r.t.Helper()
	switch where {
	case overSFTP:
		return r.sshInstanceOn(server, name, url)
	case noAccess:
		inst, err := r.instances.Create(r.t.Context(), name, url, "", "", nil, nil, false, new(false))
		require.NoError(r.t, err)
		return inst
	case onDisk:
	}
	return r.localInstance(name, url)
}

func pathOn(where side, dir string) string {
	if where != overSFTP || filepath.VolumeName(dir) == "" {
		return dir
	}
	return "/" + filepath.ToSlash(dir)
}

func (r *rig) srcPath(elem ...string) string {
	return pathOn(r.srcSide, filepath.Join(append([]string{r.srcDir}, elem...)...))
}

func (r *rig) seed(s show) {
	r.t.Helper()
	write(r.t, filepath.Join(r.srcDir, showName), s.files)
	r.src.Seed(s.data, r.srcPath())
}

func write(t *testing.T, dir string, files map[string][]byte) {
	t.Helper()
	require.NoError(t, os.MkdirAll(dir, 0o755))
	for name, data := range files {
		require.NoError(t, os.WriteFile(filepath.Join(dir, name), data, 0o600))
	}
}

func (r *rig) request(s show) transfer.Request {
	return transfer.Request{SourceInstanceID: r.source.ID, Hash: s.hash, TargetInstanceID: r.target.ID}
}

func (r *rig) run(req transfer.Request) *transfer.Record {
	r.t.Helper()
	id, err := r.svc.Start(r.t.Context(), req)
	require.NoError(r.t, err)
	r.svc.Wait()
	record, err := r.store.Get(r.t.Context(), id)
	require.NoError(r.t, err)
	return record
}

func tree(t *testing.T, dir string) map[string]string {
	t.Helper()
	out := map[string]string{}
	require.NoError(t, filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		require.NoError(t, err)
		if d.IsDir() {
			return nil
		}
		data, err := os.ReadFile(path)
		require.NoError(t, err)
		rel, err := filepath.Rel(dir, path)
		require.NoError(t, err)
		out[filepath.ToSlash(rel)] = string(data)
		return nil
	}))
	return out
}

func contents(s show, folder string) map[string]string {
	out := map[string]string{}
	for name, data := range s.files {
		out[folder+"/"+name] = string(data)
	}
	return out
}

func TestTransferMovesATorrent(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)

	record := r.run(r.request(s))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, transfer.WaySFTP, record.Way)
	for _, line := range record.Log {
		require.Nil(t, line.Hint, line.Message)
	}
	require.Equal(t, contents(s, showName), tree(t, r.dstDir), "the target has the files, and no temporary file")
	require.Equal(t, transfer.FlushConfirmed, record.FlushState)
	require.Equal(t, []byte{0b1111_1000}, record.Members[0].ProvenPieces, "the 5 pieces are Proven pieces")
	require.Equal(t, 1, r.dst.Writes("torrents/add"), "a confirmed flush of every piece needs no check on the target")
	add := r.dst.LastParams("torrents/add")
	require.Equal(t, "true", add.Get("seedMode"))
	require.Equal(t, "false", add.Get("autoTMM"))
	require.Equal(t, r.dstDir, add.Get("savepath"))
	seeding, err := r.sync.GetTorrentRefsFresh(t.Context(), r.target.ID, qbittorrent.TorrentRefFilter{Hashes: infohash.ParseAll([]string{s.hash})})
	require.NoError(t, err)
	require.Len(t, seeding, 1)
	require.Equal(t, "stalledUP", string(seeding[0].State))

	require.False(t, r.src.Has(s.hash))
	require.Empty(t, tree(t, r.srcDir))
	_, err = os.Stat(filepath.Join(r.srcDir, showName))
	require.ErrorIs(t, err, fs.ErrNotExist, "the emptied folder goes too")
	require.False(t, r.store.IsClaimed(r.source.ID, mustParse(t, s.hash)), "the finished Transfer releases the torrent")
}

func TestTransferFollowsTheAfterChoice(t *testing.T) {
	for _, tc := range []struct {
		name          string
		options       transfer.Options
		sourceStopped bool
		targetState   string
		writes        []string
	}{
		{name: "keep seeding on both", options: transfer.Options{After: transfer.AfterKeepSeeding}, targetState: "stalledUP",
			writes: []string{"homelab torrents/start"}},
		{name: "leave stopped on the target", options: transfer.Options{After: transfer.AfterKeepSeeding, LeaveStopped: true},
			targetState: "stoppedUP"},
		{name: "keep the source stopped", options: transfer.Options{After: transfer.AfterKeepStopped}, sourceStopped: true, targetState: "stalledUP",
			writes: []string{"seedbox torrents/stop", "homelab torrents/start"}},
		{name: "keep the source stopped and leave the target stopped", options: transfer.Options{After: transfer.AfterKeepStopped, LeaveStopped: true},
			sourceStopped: true, targetState: "stoppedUP", writes: []string{"seedbox torrents/stop"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			var mu sync.Mutex
			var writes []string
			record := func(side string) func(string) {
				return func(endpoint string) {
					if endpoint == "torrents/stop" || endpoint == "torrents/start" {
						mu.Lock()
						writes = append(writes, side+" "+endpoint)
						mu.Unlock()
					}
				}
			}
			r.src.SetOnWrite(record("seedbox"))
			r.dst.SetOnWrite(record("homelab"))
			req := r.request(s)
			req.Options = tc.options

			done := r.run(req)

			require.Equal(t, transfer.StateDone, done.State, done.FailureReason)
			require.Equal(t, contents(s, showName), tree(t, r.srcDir), "the source keeps its files")
			require.True(t, r.src.Has(s.hash), "the source keeps the torrent")
			require.Equal(t, tc.sourceStopped, r.src.Stopped(s.hash))
			seeding, err := r.sync.GetTorrentRefsFresh(t.Context(), r.target.ID, qbittorrent.TorrentRefFilter{Hashes: infohash.ParseAll([]string{s.hash})})
			require.NoError(t, err)
			require.Len(t, seeding, 1)
			require.Equal(t, tc.targetState, string(seeding[0].State))
			mu.Lock()
			defer mu.Unlock()
			require.Equal(t, tc.writes, writes, "the source stops before the target starts")
			require.Zero(t, r.src.Writes("torrents/delete"))
		})
	}
}

func TestTransferPutsATorrentAtTheSavePathOfItsCategory(t *testing.T) {
	for _, tc := range []struct {
		name         string
		categoryPath string
		folder       string
	}{
		{name: "category with its own save path", categoryPath: "sorted", folder: "sorted"},
		{name: "category without a save path", folder: "archive"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			if tc.categoryPath != "" {
				r.dst.AddCategory("archive", filepath.Join(r.dstDir, tc.categoryPath))
			} else {
				r.dst.AddCategory("archive", "")
			}
			s := newShow(t, showName)
			r.seed(s)
			req := r.request(s)
			req.Placement.Category = transfer.Given("archive")

			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, contents(s, tc.folder+"/"+showName), tree(t, r.dstDir))
			landed, err := r.sync.GetTorrentRefsFresh(t.Context(), r.target.ID, qbittorrent.TorrentRefFilter{Hashes: infohash.ParseAll([]string{s.hash})})
			require.NoError(t, err)
			require.Len(t, landed, 1)
			require.Equal(t, "archive", landed[0].Category)
			require.Equal(t, filepath.Join(r.dstDir, tc.folder), landed[0].SavePath)
		})
	}
}

func TestTransferLeavesATorrentOnAutomaticManagement(t *testing.T) {
	for _, tc := range []struct {
		name      string
		automatic bool
		category  string
		savePath  string
		folder    string
		managed   bool
	}{
		{name: "the target manages a category", automatic: true, category: "archive", folder: "sorted", managed: true},
		{name: "the target manages no category", automatic: true, managed: true},
		{name: "the request names a save path", automatic: true, category: "archive", savePath: "picked", folder: "picked"},
		{name: "the target adds on manual management", category: "archive", folder: "sorted"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			r.dst.AutoManagement = tc.automatic
			r.dst.AddCategory("archive", filepath.Join(r.dstDir, "sorted"))
			s := newShow(t, showName)
			r.seed(s)
			req := r.request(s)
			req.Placement = transfer.PlacementRequest{Category: transfer.Given(tc.category)}
			if tc.savePath != "" {
				req.Placement.SavePath = transfer.Given(filepath.Join(r.dstDir, tc.savePath))
			}

			record := r.run(req)

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, contents(s, path.Join(tc.folder, showName)), tree(t, r.dstDir))
			landed, err := r.sync.GetTorrentRefsFresh(t.Context(), r.target.ID, qbittorrent.TorrentRefFilter{Hashes: infohash.ParseAll([]string{s.hash})})
			require.NoError(t, err)
			require.Len(t, landed, 1)
			require.Equal(t, tc.managed, landed[0].AutoManaged)
			require.Equal(t, filepath.Join(r.dstDir, tc.folder), landed[0].SavePath)
			require.True(t, r.seeding(r.target.ID, s.hash), "the target seeds the torrent")
		})
	}
}

func TestTransferRefuses(t *testing.T) {
	for _, tc := range []struct {
		name   string
		setup  func(r *rig, s show) transfer.Request
		reason string
		moving bool
	}{
		{name: "a source before qBittorrent 5.1", setup: func(r *rig, s show) transfer.Request {
			r.src.WebAPIVersion = "2.11.2"
			return r.request(s)
		}, reason: "Transfer needs qBittorrent 5.1 or newer. Update qBittorrent on seedbox."},
		{name: "a target before qBittorrent 5.1", setup: func(r *rig, s show) transfer.Request {
			r.dst.WebAPIVersion = "2.11.2"
			return r.request(s)
		}, reason: "Transfer needs qBittorrent 5.1 or newer. Update qBittorrent on homelab."},
		{name: "an incomplete torrent", setup: func(r *rig, s show) transfer.Request {
			r.src.HashCheck = true
			require.NoError(t, os.WriteFile(filepath.Join(r.srcDir, showName, "Show.S01E02.mkv"), []byte("damaged"), 0o600))
			require.NoError(t, r.sync.BulkAction(t.Context(), r.source.ID, []string{s.hash}, "recheck"))
			_, err := r.sync.GetTorrentRefsFresh(t.Context(), r.source.ID, qbittorrent.TorrentRefFilter{})
			require.NoError(t, err, "the sync after the recheck still shows the row from before it")
			return r.request(s)
		}, reason: "Only complete torrents can move"},
		{name: "a torrent with skipped files", setup: func(r *rig, s show) transfer.Request {
			require.NoError(t, r.sync.SetTorrentFilePriority(t.Context(), r.source.ID, s.hash, []int{1}, 0, qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
			return r.request(s)
		}, reason: "Torrents with skipped files are unsupported"},
		{name: "a hybrid torrent", setup: func(r *rig, s show) transfer.Request {
			r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.InfohashV2 = strings.Repeat("ab", 32) })
			return r.request(s)
		}, reason: "v2 and hybrid torrents are unsupported"},
		{name: "a source that swapped two file names", setup: func(r *rig, s show) transfer.Request {
			r.renameOnSource(s, "Show.S01E01.mkv", "Show.S01E01.tmp", "Show.S01E02.mkv", "Show.S01E01.mkv",
				"Show.S01E01.tmp", "Show.S01E02.mkv")
			return r.request(s)
		}, reason: showName + "/Show.S01E02.mkv has the original name of another file of " + showName + "."},
		{name: "a source that moved a file to the original name of another", setup: func(r *rig, s show) transfer.Request {
			r.renameOnSource(s, "Show.S01E01.mkv", "Show.S01E00.mkv", "Show.S01E02.mkv", "Show.S01E01.mkv")
			return r.request(s)
		}, reason: showName + "/Show.S01E01.mkv has the original name of another file of " + showName + "."},
		{name: "a source that moved a file to the original name of another in other case", setup: func(r *rig, s show) transfer.Request {
			r.renameOnSource(s, "Show.S01E01.mkv", "Show.S01E00.mkv", "Show.S01E02.mkv", "show.s01e01.mkv")
			return r.request(s)
		}, reason: showName + "/show.s01e01.mkv has the original name of another file of " + showName + "."},
		{name: "a source without a common folder that moved a file to the original name of another", setup: func(r *rig, s show) transfer.Request {
			for _, rename := range [][2]string{{"Show.S01E01.mkv", "Show.S01E02.mkv"}, {"Show.S01E02.mkv", "Extras/Show.S01E02.mkv"}} {
				require.NoError(t, r.sync.RenameTorrentFile(t.Context(), r.source.ID, s.hash, showName+"/"+rename[0], rename[1], qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
			}
			return r.request(s)
		}, reason: "Show.S01E02.mkv has the original name of another file of " + showName + "."},
		{name: "a torrent that qBittorrent moves", setup: func(r *rig, s show) transfer.Request {
			r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.Moving = true })
			return r.request(s)
		}, reason: "qBittorrent is moving " + showName + ".", moving: true},
		{name: "a group member that qBittorrent moves", setup: func(r *rig, s show) transfer.Request {
			episode := r.seedEpisode(s)
			r.src.Edit(episode, func(t *qbtstub.Torrent) { t.Moving = true })
			return r.request(s)
		}, reason: "Show.S01E01.mkv shares the files of this torrent: qBittorrent is moving Show.S01E01.mkv.", moving: true},
		{name: "a torrent already on the target", setup: func(r *rig, s show) transfer.Request {
			write(t, filepath.Join(r.dstDir, showName), s.files)
			r.dst.Seed(s.data, r.dstDir)
			return r.request(s)
		}, reason: "Already on the target: homelab has this torrent."},
		{name: "a helper torrent", setup: func(r *rig, s show) transfer.Request {
			require.NoError(t, r.store.RegisterHelper(t.Context(), transfer.Helper{InstanceID: r.source.ID, Hash: mustParse(t, s.hash),
				Random: []byte("salt"), Owner: transfer.OwnerShare, OwnerID: 1}))
			return r.request(s)
		}, reason: "qui added this torrent for a Transfer or a Share."},
		{name: "one instance on both sides", setup: func(r *rig, s show) transfer.Request {
			req := r.request(s)
			req.TargetInstanceID = r.source.ID
			return req
		}, reason: "The Transfer source and the Transfer target are the same instance."},
		{name: "a copy through qui to a target without file access", setup: func(r *rig, s show) transfer.Request {
			other, err := r.instances.Create(t.Context(), "other client", r.dst.URL, "", "", nil, nil, false, new(false))
			require.NoError(t, err)
			req := r.request(s)
			req.TargetInstanceID = other.ID
			req.Options.ForcedWay = transfer.WaySFTP
			return req
		}, reason: "A copy through qui needs file access to other client, on qui's own disk or over SSH."},
		{name: "an unknown way", setup: func(r *rig, s show) transfer.Request {
			req := r.request(s)
			req.Options.ForcedWay = "carrier pigeon"
			return req
		}, reason: `Unknown way: "carrier pigeon".`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			req := tc.setup(r, s)

			_, err := r.svc.Start(t.Context(), req)

			var refusal *transfer.RefusalError
			require.ErrorAs(t, err, &refusal)
			require.Contains(t, refusal.Reason, tc.reason)
			require.Equal(t, tc.moving, errors.Is(err, transfer.ErrMoving), "a rule waits for the end of a move")
			require.False(t, r.store.IsClaimed(r.source.ID, mustParse(t, s.hash)), "a refused Transfer claims nothing")
			require.Zero(t, r.dst.Writes("torrents/add"))
		})
	}
}

func (r *rig) renameOnSource(s show, names ...string) {
	r.t.Helper()
	for pair := range slices.Chunk(names, 2) {
		require.NoError(r.t, r.sync.RenameTorrentFile(r.t.Context(), r.source.ID, s.hash, showName+"/"+pair[0], showName+"/"+pair[1], qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
	}
}

func TestTransferKeepsTheFileNamesOfTheSource(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.renameOnSource(s, "Show.S01E01.mkv", "Show.S01E00.mkv", "Show.S01E02.mkv", "Show.S01E03.mkv")

	record := r.run(r.request(s))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, map[string]string{
		showName + "/Show.S01E00.mkv": string(s.files["Show.S01E01.mkv"]),
		showName + "/Show.S01E03.mkv": string(s.files["Show.S01E02.mkv"]),
	}, tree(t, r.dstDir))
	files, err := r.sync.GetTorrentFiles(t.Context(), r.target.ID, s.hash, qbittorrent.FileListRead{Freshness: qbittorrent.FilesFresh()})
	require.NoError(t, err)
	require.Equal(t, []string{showName + "/Show.S01E00.mkv", showName + "/Show.S01E03.mkv"},
		[]string{(*files)[0].Name, (*files)[1].Name})
}

func TestTransferKeepsARenameInCase(t *testing.T) {
	for _, tc := range []struct {
		name   string
		target side
	}{
		{name: "on disk", target: onDisk},
		{name: "over SFTP", target: overSFTP},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRigOn(t, overSFTP, tc.target)
			s := newShow(t, showName)
			r.seed(s)
			r.renameOnSource(s, "Show.S01E01.mkv", "Show.S01e01.mkv")

			record := r.run(r.request(s))

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.Equal(t, map[string]string{
				showName + "/Show.S01e01.mkv": string(s.files["Show.S01E01.mkv"]),
				showName + "/Show.S01E02.mkv": string(s.files["Show.S01E02.mkv"]),
			}, tree(t, r.dstDir))
		})
	}
}

func ignoresCase(t *testing.T, dir string) bool {
	t.Helper()
	probe := filepath.Join(dir, "case-probe")
	require.NoError(t, os.WriteFile(probe, nil, 0o600))
	defer func() { require.NoError(t, os.Remove(probe)) }()
	_, err := os.Lstat(filepath.Join(dir, "CASE-PROBE"))
	return err == nil
}

func (r *rig) seedEpisode(s show) string {
	r.t.Helper()
	episode := "Show.S01E01.mkv"
	file, hash := singleFileTorrent(r.t, episode, s.files[episode])
	r.src.Seed(file, r.srcPath(showName))
	return hash
}

func singleFileTorrent(t *testing.T, name string, data []byte) ([]byte, string) {
	t.Helper()
	info := metainfo.Info{Name: name, PieceLength: 16, Length: int64(len(data))}
	for chunk := range slices.Chunk(data, 16) {
		sum := sha1.Sum(chunk)
		info.Pieces = append(info.Pieces, sum[:]...)
	}
	infoBytes, err := bencode.Marshal(info)
	require.NoError(t, err)
	mi := metainfo.MetaInfo{InfoBytes: infoBytes}
	var buf bytes.Buffer
	require.NoError(t, mi.Write(&buf))
	return buf.Bytes(), mi.HashInfoBytes().HexString()
}

func TestTransferRecordsTheSizeOfItsTorrent(t *testing.T) {
	r := newRig(t)
	show := newShow(t, showName)
	r.seed(show)
	id, err := r.svc.Start(t.Context(), r.request(show))
	require.NoError(t, err)
	r.svc.Wait()
	record, err := r.store.Get(t.Context(), id)
	require.NoError(t, err)
	require.Equal(t, int64(70), record.Size, "the two files of the show hold 40 and 30 bytes")
}

func TestTransferQueuesBySource(t *testing.T) {
	r := newRig(t)
	first, second := newShow(t, showName), newShow(t, "Other.Show.S02.720p-GRP")
	r.seed(first)
	write(t, filepath.Join(r.srcDir, "Other.Show.S02.720p-GRP"), second.files)
	r.src.Seed(second.data, r.srcPath())
	copying, held := make(chan struct{}), make(chan struct{})
	release := sync.OnceFunc(func() { close(held) })
	t.Cleanup(release)
	var once sync.Once
	r.disk.onWrite = func(string) {
		once.Do(func() {
			close(copying)
			<-held
		})
	}

	firstID, err := r.svc.Start(t.Context(), r.request(first))
	require.NoError(t, err)
	<-copying
	secondID, err := r.svc.Start(t.Context(), r.request(second))
	require.NoError(t, err)
	waiting, err := r.store.Get(t.Context(), secondID)
	require.NoError(t, err)
	require.Equal(t, transfer.StateWaiting, waiting.State)
	_, err = r.svc.Start(t.Context(), r.request(second))
	require.ErrorIs(t, err, transfer.ErrClaimed, "a waiting Transfer holds its torrent")
	release()
	r.svc.Wait()

	for _, id := range []int64{firstID, secondID} {
		record, err := r.store.Get(t.Context(), id)
		require.NoError(t, err)
		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	}
}

func TestCancelOfAWaitingTransferRunsNoCleanup(t *testing.T) {
	r := newRig(t)
	first, second := newShow(t, showName), newShow(t, "Other.Show.S02.720p-GRP")
	r.seed(first)
	write(t, filepath.Join(r.srcDir, "Other.Show.S02.720p-GRP"), second.files)
	r.src.Seed(second.data, r.srcPath())
	copying, held := make(chan struct{}), make(chan struct{})
	release := sync.OnceFunc(func() { close(held) })
	t.Cleanup(release)
	var once sync.Once
	r.disk.onWrite = func(string) {
		once.Do(func() {
			close(copying)
			<-held
		})
	}

	firstID, err := r.svc.Start(t.Context(), r.request(first))
	require.NoError(t, err)
	<-copying
	secondID, err := r.svc.Start(t.Context(), r.request(second))
	require.NoError(t, err)
	require.NoError(t, r.svc.Cancel(t.Context(), secondID))
	require.False(t, r.get(secondID).FinishedAt.IsZero(), "the Transfer ended before Cancel answered")
	release()
	r.svc.Wait()

	cancelled := r.get(secondID)
	require.Equal(t, transfer.StateCancelled, cancelled.State)
	steps := make([]string, 0, len(cancelled.Steps))
	for _, step := range cancelled.Steps {
		steps = append(steps, step.Name)
	}
	require.Equal(t, []string{"start", "cancelled"}, steps, "no cleanup step")
	require.False(t, r.store.IsClaimed(r.source.ID, mustParse(t, second.hash)), "the cancel frees the torrent")
	require.False(t, r.src.Stopped(second.hash))
	require.Equal(t, transfer.StateDone, r.get(firstID).State)
}

func TestASavedCancelEndsTheTransferAtTheNextStart(t *testing.T) {
	r := newRig(t)
	record := r.waiting("bbbb")
	record.State, record.RetryAt = transfer.StateCancelled, time.Time{}
	record.Steps = []transfer.Step{{Name: "start", At: r.now()}, {Name: string(transfer.StateCancelled), At: r.now()}}
	require.NoError(t, r.store.Save(t.Context(), record))
	require.True(t, r.store.IsClaimed(r.source.ID, hashOf("bbbb")))

	r.restart()
	r.svc.Wait()

	cancelled := r.get(record.ID)
	require.Equal(t, transfer.StateCancelled, cancelled.State)
	require.False(t, cancelled.FinishedAt.IsZero(), "the Transfer ended")
	steps := make([]string, 0, len(cancelled.Steps))
	for _, step := range cancelled.Steps {
		steps = append(steps, step.Name)
	}
	require.Equal(t, []string{"start", "cancelled"}, steps, "the Transfer did not run")
	require.False(t, r.store.IsClaimed(r.source.ID, hashOf("bbbb")), "the end frees the torrent")
}

func TestACancelIsSavedBeforeCancelAnswers(t *testing.T) {
	r := newRig(t)
	first, second := newShow(t, showName), newShow(t, "Other.Show.S02.720p-GRP")
	r.seed(first)
	write(t, filepath.Join(r.srcDir, "Other.Show.S02.720p-GRP"), second.files)
	r.src.Seed(second.data, r.srcPath())
	r.dst.Reject = http.StatusInternalServerError
	firstID, secondID := r.run(r.request(first)).ID, r.run(r.request(second)).ID
	r.dst.Reject = 0
	require.Equal(t, transfer.StateFailed, r.get(secondID).State)
	require.False(t, r.get(secondID).RetryAt.IsZero())

	removing, held := make(chan struct{}), make(chan struct{})
	release := sync.OnceFunc(func() { close(held) })
	t.Cleanup(release)
	var once sync.Once
	r.disk.failRemove = func(string) bool {
		once.Do(func() {
			close(removing)
			<-held
		})
		return false
	}
	require.NoError(t, r.svc.Cancel(t.Context(), firstID))
	<-removing
	require.NoError(t, r.svc.Cancel(t.Context(), secondID))

	saved := r.get(secondID)
	require.Equal(t, transfer.StateCancelled, saved.State)
	require.True(t, saved.RetryAt.IsZero(), "the next start does not wait for the retry time")
	require.Equal(t, "clean up", saved.Steps[len(saved.Steps)-1].Name)

	release()
	r.svc.Wait()
	for _, id := range []int64{firstID, secondID} {
		record := r.get(id)
		require.Equal(t, transfer.StateCancelled, record.State, record.FailureReason)
		require.False(t, record.FinishedAt.IsZero())
	}
	require.Empty(t, tree(t, r.dstDir))
}

func TestTransferStopsAtAConflict(t *testing.T) {
	for _, tc := range []struct {
		name     string
		rename   []string
		theirs   string
		sameSize bool
		inCase   bool
	}{
		{name: "a file at a name that the copy writes", theirs: "Show.S01E02.mkv"},
		{name: "a file at the original name of a renamed file", rename: []string{"Show.S01E01.mkv", "Show.S01E00.mkv"},
			theirs: "Show.S01E01.mkv", sameSize: true},
		{name: "a file at the original name of a file renamed in case", rename: []string{"Show.S01E01.mkv", "Show.S01e01.mkv"},
			theirs: "Show.S01E01.mkv", sameSize: true, inCase: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			if tc.inCase && ignoresCase(t, r.dstDir) {
				t.Skip("the target ignores case, so it cannot hold a second file at the old name")
			}
			s := newShow(t, showName)
			r.seed(s)
			r.renameOnSource(s, tc.rename...)
			theirs := []byte("theirs")
			if tc.sameSize {
				theirs = bytes.Repeat([]byte("t"), len(s.files[tc.theirs]))
			}
			write(t, filepath.Join(r.dstDir, showName), map[string][]byte{tc.theirs: theirs})

			record := r.run(r.request(s))

			require.Equal(t, transfer.StateFailed, record.State, "target: %v", tree(t, r.dstDir))
			require.Contains(t, record.FailureReason, "Conflict: a file is in the way on homelab at "+filepath.Join(r.dstDir, showName, tc.theirs))
			require.Equal(t, map[string]string{showName + "/" + tc.theirs: string(theirs)}, tree(t, r.dstDir))
			require.True(t, r.src.Has(s.hash))
			require.False(t, r.src.Stopped(s.hash))
		})
	}
}

func TestTransferRetriesALookupThatGetsNoAnswer(t *testing.T) {
	const episode, temp = "Show.S01E01.mkv", "Show.S01E01.mkv.qui-transfer-1"
	for _, tc := range []struct {
		name      string
		op, at    string
		onSource  bool
		rename    []string
		theirs    bool
		resumed   bool
		crashAt   string
		placed    func(oldname, newname string) error
		headStart bool
	}{
		{name: "a name of the Transfer torrent on the source", at: temp, onSource: true},
		{name: "a temporary name", at: temp},
		{name: "a file of the torrent", at: episode},
		{name: "the original name of a renamed file", at: episode, rename: []string{episode, "Show.S01E00.mkv"}},
		{name: "the folder of a file renamed in case", at: showName, rename: []string{episode, "Show.S01e01.mkv"}, theirs: true},
		{name: "a file of the torrent on a resume", at: episode, resumed: true},
		{name: "a temporary file on a resume", at: temp, resumed: true},
		{name: "a file in place on a resume", at: temp, resumed: true, crashAt: "after:place", placed: os.Link},
		{name: "a file renamed into place on a resume", at: episode, resumed: true, crashAt: "after:place", placed: os.Rename},
		{name: "the save path", op: "openroot"},
		{name: "the link of a head start", op: "link", at: episode + ".qui-link-1", headStart: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			if tc.theirs && ignoresCase(t, r.dstDir) {
				t.Skip("the target ignores case, so it cannot hold a second file at the old name")
			}
			s := newShow(t, showName)
			r.seed(s)
			r.renameOnSource(s, tc.rename...)
			source := tree(t, r.srcDir)
			want := maps.Clone(source)
			if tc.theirs {
				theirs := bytes.Repeat([]byte("t"), len(s.files[episode]))
				write(t, filepath.Join(r.dstDir, showName), map[string][]byte{episode: theirs})
				want[showName+"/"+episode] = string(theirs)
			}
			if tc.headStart {
				write(t, filepath.Join(r.dstDir, showName), map[string][]byte{episode: s.files[episode]})
			}
			req := r.request(s)
			if tc.onSource {
				r.connect()
				req.Options.ForcedWay = transfer.WayBitTorrent
			}
			lost := func(op, name string) bool {
				return (tc.op == "" && op != "openroot" && op != "link" || op == tc.op) &&
					strings.HasPrefix(name, pathOn(overSFTP, r.srcDir)) == tc.onSource &&
					(tc.at == "" || path.Base(filepath.ToSlash(name)) == tc.at)
			}

			var record *transfer.Record
			var copied map[string]string
			if tc.resumed {
				runCrashChild(t, crash{DB: r.dbPath, Request: req, At: cmp.Or(tc.crashAt, "write:3")}, newCrashChild(), false)
				if tc.placed != nil {
					dir := filepath.Join(r.dstDir, showName)
					require.NoError(t, tc.placed(filepath.Join(dir, temp), filepath.Join(dir, episode)))
				}
				copied = tree(t, r.dstDir)
				require.NotEmpty(t, copied)
				r.disk.lostAt = lost
				r.restart()
				r.svc.Wait()
				var id int64
				require.NoError(t, r.db.QueryRowContext(t.Context(), `SELECT id FROM torrent_transfers`).Scan(&id))
				record = r.get(id)
			} else {
				r.disk.lostAt = lost
				record = r.run(req)
			}

			require.Equal(t, transfer.StateFailed, record.State)
			require.Equal(t, transfer.FailureTemporary, record.FailureClass, record.FailureReason)
			require.Contains(t, record.FailureReason, fsops.ErrConnectionLost.Error())
			require.True(t, record.FinishedAt.IsZero())
			require.True(t, r.store.IsClaimed(r.source.ID, mustParse(t, s.hash)))
			require.Equal(t, source, tree(t, r.srcDir), "the source keeps its files")
			switch {
			case tc.resumed:
				require.Equal(t, copied, tree(t, r.dstDir), "qui keeps what it copied")
			case tc.rename != nil:
				require.Equal(t, want, tree(t, r.dstDir), "qui keeps the copy in place")
			case tc.onSource:
				require.Zero(t, r.src.Writes("torrents/renameFile"))
				r.requireNoHelpers(record)
			case tc.headStart:
				require.Equal(t, map[string]string{showName + "/" + episode: string(s.files[episode])}, tree(t, r.dstDir))
			}
		})
	}
}

func TestTransferKeepsAFileInTheWayWhenItCannotRemoveItsCopy(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	theirs := filepath.Join(r.dstDir, showName, "Show.S01E02.mkv")
	var writeErr error
	put := sync.OnceFunc(func() { writeErr = os.WriteFile(theirs, []byte("theirs"), 0o600) })
	r.disk.onWrite = func(string) { put() }
	r.disk.failRemove = func(name string) bool {
		return strings.HasPrefix(name, showName+"/Show.S01E02.mkv.qui-transfer-")
	}

	record := r.run(r.request(s))

	require.NoError(t, writeErr)
	require.Equal(t, transfer.StateFailed, record.State)
	require.Contains(t, record.FailureReason, "Conflict: a file is in the way on homelab")
	data, err := os.ReadFile(theirs)
	require.NoError(t, err, "the cleanup keeps the file in the way")
	require.Equal(t, "theirs", string(data))
	require.True(t, r.src.Has(s.hash))
}

func TestTransferFailsWhenTheSourceChanges(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(r *rig, s show)
		reason string
		class  transfer.FailureClass
	}{
		{name: "a move", change: func(r *rig, s show) {
			r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.SavePath = filepath.Join(r.srcDir, "moved") })
		}, reason: "it moved", class: transfer.FailurePermanent},
		{name: "a move that has not ended", change: func(r *rig, s show) {
			r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.Moving = true })
		}, reason: "it moved", class: transfer.FailurePermanent},
		{name: "a rename", change: func(r *rig, s show) {
			r.src.Edit(s.hash, func(t *qbtstub.Torrent) { t.Name = "Show.S01.REPACK.1080p-GRP" })
		}, reason: "it was renamed", class: transfer.FailureTemporary},
		{name: "a file rename", change: func(r *rig, s show) {
			require.NoError(t, r.sync.RenameTorrentFile(r.t.Context(), r.source.ID, s.hash,
				showName+"/Show.S01E02.mkv", showName+"/Show.S01E02.REPACK.mkv", qbittorrent.Actor{Kind: qbittorrent.ActorUser}))
		}, reason: "a file was renamed", class: transfer.FailurePermanent},
		{name: "a recheck", change: func(r *rig, s show) {
			r.src.CheckSyncs = 1000
			require.NoError(t, r.sync.BulkAction(r.t.Context(), r.source.ID, []string{s.hash}, "recheck"))
		}, reason: "the check of qBittorrent did not end", class: transfer.FailureTemporary},
		{name: "a file that grows", change: func(r *rig, s show) {
			f, err := os.OpenFile(filepath.Join(r.srcDir, showName, "Show.S01E02.mkv"), os.O_APPEND|os.O_WRONLY, 0o600)
			require.NoError(t, err)
			_, err = f.WriteString("more")
			require.NoError(t, err)
			require.NoError(t, f.Close())
		}, reason: "the file " + showName + "/Show.S01E02.mkv changed its size", class: transfer.FailureTemporary},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRig(t)
			s := newShow(t, showName)
			r.seed(s)
			var once sync.Once
			r.disk.onWrite = func(string) { once.Do(func() { tc.change(r, s) }) }

			record := r.run(r.request(s))

			require.Equal(t, transfer.StateFailed, record.State)
			require.Contains(t, record.FailureReason, "The torrent changed on the source during the copy: "+tc.reason)
			require.Equal(t, tc.class, record.FailureClass)
			if tc.class == transfer.FailurePermanent {
				require.Empty(t, tree(t, r.dstDir), "qui removes what it wrote")
			} else {
				require.NotEmpty(t, tree(t, r.dstDir), "qui keeps what it wrote")
				require.True(t, r.store.IsClaimed(r.source.ID, mustParse(t, s.hash)))
			}
			require.True(t, r.src.Has(s.hash))
			require.Zero(t, r.dst.Writes("torrents/add"))
		})
	}
}

func TestTransferWaitsForARecheckOnTheSource(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.src.CheckSyncs = 5
	var once sync.Once
	r.disk.onWrite = func(string) {
		once.Do(func() {
			require.NoError(t, r.sync.BulkAction(r.t.Context(), r.source.ID, []string{s.hash}, "recheck"))
		})
	}

	record := r.run(r.request(s))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, contents(s, showName), tree(t, r.dstDir))
	require.Equal(t, 1, strings.Count(logOf(record), "qui waits for the check to end"))
}

func TestTransferChecksOnTheTargetWithoutAConfirmedFlush(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	r.disk.unconfirmed = true
	helperAtAdd := map[string]bool{}
	r.dst.OnAdd = func(hash string) { helperAtAdd[hash] = r.store.IsHelper(r.target.ID, hash) }

	record := r.run(r.request(s))

	require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
	require.Equal(t, transfer.FlushUnconfirmed, record.FlushState)
	require.Empty(t, record.Members[0].ProvenPieces, "no flush was confirmed, so no piece is proven")
	helpers, err := r.store.HelpersOf(t.Context(), transfer.OwnerTransfer, record.ID)
	require.NoError(t, err)
	require.Len(t, helpers, 1)
	require.Equal(t, map[string]bool{helpers[0].Hash.String(): true, s.hash: false}, helperAtAdd,
		"the helper had its registry row at its add")
	require.False(t, r.dst.Has(helpers[0].Hash.String()), "qui removed the helper")
	require.Equal(t, contents(s, showName), tree(t, r.dstDir))
	require.Contains(t, logOf(record), "Proof: the check on homelab passed all 5 pieces.")
	require.False(t, r.src.Has(s.hash))
}

func logOf(record *transfer.Record) string {
	lines := make([]string, 0, len(record.Log))
	for _, line := range record.Log {
		lines = append(lines, line.Message)
	}
	return strings.Join(lines, "\n")
}

func TestTransferCloseGivesUpOnARunThatDoesNotStop(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)
	stalled, held := make(chan struct{}), make(chan struct{})
	stall, release := sync.OnceFunc(func() { close(stalled) }), sync.OnceFunc(func() { close(held) })
	t.Cleanup(release)
	r.disk.onWrite = func(string) {
		stall()
		<-held
	}

	id, err := r.svc.Start(t.Context(), r.request(s))
	require.NoError(t, err)
	<-stalled
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	closed := make(chan error, 1)
	go func() { closed <- r.svc.Close(ctx) }()
	select {
	case err := <-closed:
		require.ErrorIs(t, err, context.DeadlineExceeded)
	case <-time.After(5 * time.Second):
		require.FailNow(t, "Close still waits for a write that ignores the stop")
	}

	release()
	r.svc.Wait()
	record, err := r.store.Get(t.Context(), id)
	require.NoError(t, err)
	require.True(t, record.FinishedAt.IsZero(), "the Transfer stays unfinished")
}

func TestTransferKeepsSourceFiles(t *testing.T) {
	t.Run("a file that another torrent reads", func(t *testing.T) {
		r := newRig(t)
		s := newShow(t, showName)
		r.seed(s)
		var once sync.Once
		episode := ""
		r.disk.onWrite = func(string) { once.Do(func() { episode = r.seedEpisode(s) }) }

		record := r.run(r.request(s))

		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.False(t, r.src.Has(s.hash))
		require.True(t, r.src.Has(episode))
		require.Equal(t, contents(s, showName), tree(t, r.srcDir))
		require.Contains(t, logOf(record), "kept its files, because qui cannot check the folder of a torrent that reads them: 70 B stay in use.")
	})
	for _, tc := range []struct {
		name   string
		source side
	}{
		{"a cross-seed added after the last read, removed by qui", overSFTP},
		{"a cross-seed added after the last read, removed by qBittorrent", noAccess},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := newRigOn(t, tc.source, onDisk)
			if tc.source == noAccess {
				r.connect()
			}
			s := newShow(t, showName)
			r.seed(s)
			episode := ""
			r.dst.SetOnWrite(func(endpoint string) {
				if endpoint == "torrents/start" && episode == "" {
					episode = r.seedEpisode(s)
				}
			})

			record := r.run(r.request(s))

			require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
			require.False(t, r.src.Has(s.hash))
			require.True(t, r.src.Has(episode))
			require.Equal(t, contents(s, showName), tree(t, r.srcDir))
			require.Contains(t, logOf(record), "kept its files, because qui cannot check the folder of a torrent that reads them: 70 B stay in use.")
		})
	}
	t.Run("the torrents of the source cannot be read before the removal, so the retry checks again", func(t *testing.T) {
		r := newRigOn(t, noAccess, onDisk)
		r.connect()
		s := newShow(t, showName)
		r.seed(s)
		var unreadable atomic.Bool
		r.dst.SetOnWrite(func(endpoint string) {
			if endpoint == "torrents/start" {
				unreadable.Store(true)
			}
		})
		r.src.OnSync = func() {
			r.src.FailSyncs = 0
			if unreadable.Load() {
				r.src.FailSyncs = math.MaxInt
			}
		}

		record := r.run(r.request(s))

		require.Equal(t, transfer.FailureTemporary, record.FailureClass, record.FailureReason)
		require.Contains(t, record.FailureReason, "qui cannot read the torrents of seedbox and removes nothing there until it can")
		require.True(t, r.src.Has(s.hash))
		require.Equal(t, contents(s, showName), tree(t, r.srcDir))

		unreadable.Store(false)
		r.setClock(clock.Add(2 * time.Hour))
		r.svc.Wake()
		r.svc.Wait()

		record = r.get(record.ID)
		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.False(t, r.src.Has(s.hash))
		require.Empty(t, tree(t, r.srcDir))
		require.Contains(t, logOf(record), "Removed the torrent and its files from seedbox.")
	})
	t.Run("the read before the removal leaves out a cross-seed added after the last read", func(t *testing.T) {
		r := newRig(t)
		r.src.PartialUpdates, r.src.LeaveOutNew = true, true
		s := newShow(t, showName)
		r.seed(s)
		episode := ""
		r.dst.SetOnWrite(func(endpoint string) {
			if endpoint == "torrents/start" && episode == "" {
				episode = r.seedEpisode(s)
			}
		})

		record := r.run(r.request(s))

		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.False(t, r.src.Has(s.hash))
		require.True(t, r.src.Has(episode))
		require.Equal(t, contents(s, showName), tree(t, r.srcDir))
	})
	t.Run("the Sync snapshot of the source is older than the read before the removal", func(t *testing.T) {
		r := newRig(t)
		s := newShow(t, showName)
		r.seed(s)
		var started atomic.Bool
		r.dst.SetOnWrite(func(endpoint string) {
			if endpoint == "torrents/start" {
				started.Store(true)
			}
		})
		r.src.OnSync = func() {
			if started.Load() {
				r.pool.RemoveClient(r.source.ID)
			}
		}

		record := r.run(r.request(s))

		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.False(t, r.src.Has(s.hash))
		require.Equal(t, contents(s, showName), tree(t, r.srcDir))
		require.Contains(t, logOf(record), "kept its files, because qui cannot check which torrents read them: 70 B stay in use.")
	})
	t.Run("another instance on the same SSH server", func(t *testing.T) {
		r := newRig(t)
		s := newShow(t, showName)
		r.seed(s)
		r.sshInstance("second client", qbtstub.New(t, r.srcPath()).URL)

		record := r.run(r.request(s))

		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.False(t, r.src.Has(s.hash))
		require.Equal(t, contents(s, showName), tree(t, r.srcDir))
		require.Contains(t, logOf(record), "kept its files, because second client uses the same SSH server: 70 B stay in use.")
	})
	t.Run("another instance on the same SSH server, added while the removal waits for its retry", func(t *testing.T) {
		r := newRig(t)
		s := newShow(t, showName)
		r.seed(s)
		refused := false
		r.src.SetOnWrite(func(endpoint string) {
			r.src.Reject = 0
			if endpoint == "torrents/delete" && !refused {
				refused = true
				r.src.Reject = http.StatusInternalServerError
			}
		})
		record := r.run(r.request(s))
		require.Equal(t, transfer.FailureTemporary, record.FailureClass, record.FailureReason)
		r.sshInstance("second client", qbtstub.New(t, r.srcPath()).URL)

		r.setClock(clock.Add(2 * time.Hour))
		r.svc.Wake()
		r.svc.Wait()

		record = r.get(record.ID)
		require.Equal(t, transfer.StateDone, record.State, record.FailureReason)
		require.False(t, r.src.Has(s.hash))
		require.Equal(t, contents(s, showName), tree(t, r.srcDir))
		require.Contains(t, logOf(record), "kept its files, because second client uses the same SSH server: 70 B stay in use.")
	})
}

func TestTransferServiceIdleWithoutTransfers(t *testing.T) {
	r := newRig(t)
	s := newShow(t, showName)
	r.seed(s)

	closeService(t, r.svc)
	svc := transfer.NewService(t.Context(), r.deps)
	svc.Wake()
	closeService(t, svc)

	require.Zero(t, r.src.Requests())
	require.Zero(t, r.dst.Requests())
	require.Zero(t, r.ssh.Dials(), "no SSH connection")
	writes, creates := r.disk.log()
	require.Empty(t, writes)
	require.Empty(t, creates)
	require.Equal(t, contents(s, showName), tree(t, r.srcDir))

	backend, err := r.deps.Files.GetBackend(t.Context(), r.source.ID)
	require.NoError(t, err)
	for range 2 {
		reader, err := backend.OpenRead(t.Context(), filepath.ToSlash(filepath.Join(r.srcDir, showName, "Show.S01E01.mkv")), 0)
		require.NoError(t, err)
		_, err = io.ReadAll(reader)
		require.NoError(t, err)
		require.NoError(t, reader.Close())
	}
	require.Equal(t, 1, r.ssh.Accepts(), "other file features read on one connection")
}
