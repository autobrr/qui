// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"cmp"
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/pkg/infohash"
)

var (
	ErrBatchRunning  = errors.New("qui still starts the Transfers of another batch from this instance. Wait until it ends, or stop it")
	ErrBatchNotFound = errors.New("the Transfer batch does not exist")
	ErrBatchPlanning = errors.New("the Transfer batch still plans its torrents. Stop it first")
)

const (
	reasonHeld     = "Another Transfer holds the torrent."
	reasonMoving   = "qBittorrent is moving the torrent."
	reasonNotReady = "The torrent is not complete."
)

type BatchRequest struct {
	Request
	Hashes []string
}

type Batch struct {
	ID               int64
	SourceInstanceID int
	TargetInstanceID int
	Total            int
	Planned          int
	Started          int
	Transfers        int
	Skipped          []Skip
	Running          bool
	Stopped          bool
	StartedAt        time.Time
	EndedAt          time.Time
}

type SkipKind string

const (
	SkipHeld       SkipKind = "held"
	SkipMoving     SkipKind = "moving"
	SkipIncomplete SkipKind = "incomplete"
	SkipRefused    SkipKind = "refused"
	SkipFailed     SkipKind = "failed"
	SkipOther      SkipKind = "other"
)

const (
	maxSkipReasons = 5
	maxSkipLogs    = 10
)

type Skip struct {
	Kind     SkipKind
	Reason   string
	Torrents int
}

type batch struct {
	mu     sync.Mutex
	state  Batch
	cancel context.CancelFunc
}

func (b *batch) snapshot() Batch {
	b.mu.Lock()
	defer b.mu.Unlock()
	state := b.state
	state.Skipped = slices.Clone(b.state.Skipped)
	return state
}

func (b *batch) started(transfer bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.state.Planned++
	b.state.Started++
	if transfer {
		b.state.Transfers++
	}
}

func (b *batch) skipped(skip Skip) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.state.Planned++
	same := func(other Skip) bool { return other.Kind == skip.Kind && other.Reason == skip.Reason }
	i := slices.IndexFunc(b.state.Skipped, same)
	if i < 0 && (skip.Kind == SkipRefused || skip.Kind == SkipFailed) {
		texts := 0
		for _, other := range b.state.Skipped {
			if other.Kind == SkipRefused || other.Kind == SkipFailed {
				texts++
			}
		}
		if texts >= maxSkipReasons {
			skip = Skip{Kind: SkipOther}
			i = slices.IndexFunc(b.state.Skipped, same)
		}
	}
	if i < 0 {
		b.state.Skipped = append(b.state.Skipped, Skip{Kind: skip.Kind, Reason: skip.Reason})
		i = len(b.state.Skipped) - 1
	}
	b.state.Skipped[i].Torrents++
}

func batchID() int64 {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return int64(binary.BigEndian.Uint64(b[:]) >> 12)
}

func (s *Service) Boot() int64 { return s.boot }

func (s *Service) onClose(f func()) (stop func() bool) { return context.AfterFunc(s.ctx, f) }

func (s *Service) StartBatch(ctx context.Context, req BatchRequest) (Batch, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.ctx.Err() != nil {
		return Batch{}, errShutdown
	}
	for _, b := range s.batches {
		if state := b.snapshot(); state.SourceInstanceID == req.SourceInstanceID && state.Running {
			return Batch{}, ErrBatchRunning
		}
	}
	if err := ctx.Err(); err != nil {
		return Batch{}, err
	}
	id := batchID()
	for s.batches[id] != nil {
		id = batchID()
	}
	ctx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	stop := s.onClose(cancel)
	b := &batch{cancel: func() { stop(); cancel() }, state: Batch{ID: id, SourceInstanceID: req.SourceInstanceID, TargetInstanceID: req.TargetInstanceID,
		Total: len(req.Hashes), Running: true, StartedAt: s.deps.Now()}}
	s.batches[b.state.ID] = b
	s.wg.Go(func() { s.runBatch(ctx, b, req) })
	return b.snapshot(), nil
}

func (s *Service) runBatch(ctx context.Context, b *batch, req BatchRequest) {
	defer b.cancel()
	id := b.state.ID
	log.Info().Int64("batch", id).Int("source", req.SourceInstanceID).Int("target", req.TargetInstanceID).Int("torrents", len(req.Hashes)).
		Msg("transfer: a Transfer batch started")
	allowed := Only(infohash.ParseAll(req.Hashes)...)
	hashes := req.Hashes
	if order, ok := s.deps.Groups.(packOrder); ok {
		hashes = order.SeasonPacksFirst(ctx, req.SourceInstanceID, req.Hashes)
	}
	req.groups = s.batchGroups()
	moved := infohash.NewSet()
	planned := 0
	var skipped []string
	failures := 0
	var failure error
	skip := func(hash string, err error) {
		planned++
		outcome := skipOf(err)
		event := log.Trace()
		if len(skipped) < maxSkipLogs {
			event = log.Debug()
		}
		event.Int64("batch", id).Str("hash", hash).Str("reason", err.Error()).Msg("transfer: the Transfer batch skipped a torrent")
		skipped = append(skipped, hash)
		if outcome.Kind == SkipFailed {
			failures++
			failure = cmp.Or(failure, err)
		}
		b.skipped(outcome)
	}
	for _, raw := range hashes {
		if ctx.Err() != nil {
			break
		}
		hash, _ := infohash.Parse(raw)
		if !hash.IsZero() && moved.Has(hash) {
			b.started(false)
			planned++
			continue
		}
		if !hash.IsZero() && s.deps.Store.IsClaimed(req.SourceInstanceID, hash) {
			skip(raw, ErrClaimed)
			continue
		}
		plan, err := s.startOne(ctx, req.Request, raw, allowed)
		if err != nil && ctx.Err() != nil {
			break
		}
		if err != nil {
			skip(raw, err)
			continue
		}
		planned++
		for _, src := range plan.group {
			for _, member := range infohash.ParseAll([]string{src.torrent.Hash, src.torrent.InfohashV1, src.torrent.InfohashV2}) {
				moved.Add(member)
			}
		}
		b.started(true)
	}

	var rest []string
	for _, raw := range hashes[planned:] {
		if hash, _ := infohash.Parse(raw); !hash.IsZero() && moved.Has(hash) {
			b.started(false)
			continue
		}
		rest = append(rest, raw)
	}
	b.mu.Lock()
	b.state.Running = false
	b.state.EndedAt = s.deps.Now()
	state := b.state
	b.mu.Unlock()
	if len(rest) > 0 {
		log.Warn().Int64("batch", id).Int("source", req.SourceInstanceID).Int("torrents", len(rest)).Strs("hashes", someOf(rest)).
			Bool("stopped", state.Stopped).Msg("transfer: the Transfer batch ended before it planned these torrents")
	}
	if failures > 0 {
		log.Warn().Err(failure).Int64("batch", id).Int("torrents", failures).Msg("transfer: the Transfer batch could not plan some torrents")
	}
	log.Info().Int64("batch", id).Int("planned", state.Planned).Int("started", state.Started).Int("transfers", state.Transfers).
		Int("skipped", len(skipped)).Strs("skippedHashes", someOf(skipped)).Msg("transfer: a Transfer batch ended")
}

func someOf(hashes []string) []string {
	return hashes[:min(len(hashes), maxSkipLogs)]
}

func (s *Service) startOne(ctx context.Context, req Request, hash string, allowed Allowed) (*planned, error) {
	req.Hash, req.folderOfOldest = hash, true
	if req.LeaveCrossSeeds {
		req.Allowed = allowed
	}
	plan, err := s.start(ctx, req)
	if _, refused := errors.AsType[*RefusalError](err); err != nil && !refused && !errors.Is(err, ErrClaimed) &&
		!errors.Is(err, context.DeadlineExceeded) && ctx.Err() == nil {
		return s.start(ctx, req)
	}
	return plan, err
}

func skipOf(err error) Skip {
	if errors.Is(err, ErrClaimed) {
		return Skip{Kind: SkipHeld, Reason: reasonHeld}
	}
	refusal, refused := errors.AsType[*RefusalError](err)
	if !refused {
		return Skip{Kind: SkipFailed, Reason: err.Error()}
	}
	if _, nested := errors.AsType[*RefusalError](refusal.err); !nested {
		switch {
		case errors.Is(refusal.err, ErrMoving):
			return Skip{Kind: SkipMoving, Reason: reasonMoving}
		case errors.Is(refusal.err, errIncomplete):
			return Skip{Kind: SkipIncomplete, Reason: reasonNotReady}
		}
	}
	return Skip{Kind: SkipRefused, Reason: refusal.Reason}
}

func (s *Service) Batches() []Batch {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Batch, 0, len(s.batches))
	for _, b := range s.batches {
		out = append(out, b.snapshot())
	}
	slices.SortFunc(out, func(a, b Batch) int { return cmp.Or(a.StartedAt.Compare(b.StartedAt), cmp.Compare(a.ID, b.ID)) })
	return out
}

func (s *Service) StopBatch(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.batches[id]
	if b == nil {
		return ErrBatchNotFound
	}
	b.mu.Lock()
	if b.state.Running {
		b.state.Stopped = true
	}
	b.mu.Unlock()
	b.cancel()
	return nil
}

func (s *Service) DismissBatch(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.batches[id]
	switch {
	case b == nil:
		return ErrBatchNotFound
	case b.snapshot().Running:
		return ErrBatchPlanning
	}
	delete(s.batches, id)
	return nil
}

type BatchSummary struct {
	Torrents     int
	Bytes        int64
	BytesKnown   bool
	Way          Way
	Free         int64
	FreeKnown    bool
	FreeAt       string
	OtherFolders bool
	NoFileAccess bool
	Linked       int
}

func (s *Service) BatchSummary(ctx context.Context, req BatchRequest) (*BatchSummary, error) {
	if req.SourceInstanceID == req.TargetInstanceID {
		return nil, refuse(reasonSameInstance)
	}
	source, target, way, err := s.endpoints(ctx, req.Request)
	if err != nil {
		return nil, err
	}
	torrents, err := s.deps.Sync.GetTorrentRefs(ctx, source.ID, qbittorrent.TorrentRefFilter{Hashes: infohash.ParseAll(req.Hashes), WithHelperTorrents: true})
	if err != nil {
		return nil, fmt.Errorf("read the torrents of %s: %w", source.Name, err)
	}
	summary := &BatchSummary{Torrents: len(torrents), Way: way, NoFileAccess: models.FilesystemAccessMode(target) == models.FilesystemModeNone}
	summary.Bytes, summary.BytesKnown = s.deps.Sync.UniqueSizeOf(source.ID, torrents)
	if way == WayLocal || way == WaySFTP {
		for _, t := range torrents {
			hash, _ := infohash.Parse(t.Hash)
			if slices.ContainsFunc(s.deps.Store.LeftCrossSeeds(source.ID, hash), func(e LeftCrossSeed) bool { return e.TargetInstanceID == target.ID }) {
				summary.Linked++
			}
		}
	}

	targetFiles, err := s.deps.Files.GetBackend(ctx, target.ID)
	if err != nil {
		return nil, fmt.Errorf("read the files of %s: %w", target.Name, err)
	}
	dir := req.Placement.SavePath.Value()
	if d := pathsOf(target, targetFiles, dir); req.Placement.SavePath.IsFromSource() || dir == "" || !d.IsAbs(dir) {
		prefs, err := s.deps.Sync.GetAppPreferences(ctx, target.ID)
		if err != nil {
			return nil, fmt.Errorf("read the default save path of %s: %w", target.Name, err)
		}
		dir = prefs.SavePath
		summary.OtherFolders = req.Placement.SavePath.IsFromSource() || slices.ContainsFunc(torrents, func(t *qbt.Torrent) bool {
			category, _ := req.Placement.categoryAndTagsOf(t)
			return category != ""
		})
	}
	d := pathsOf(target, targetFiles, dir)
	summary.FreeAt = d.Clean(dir)
	summary.Free, summary.FreeKnown = s.freeAt(ctx, target, targetFiles, d, summary.FreeAt)
	return summary, nil
}
