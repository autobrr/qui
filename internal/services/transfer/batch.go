// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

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

type Skip struct {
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

func (b *batch) count(started, transfer bool, reason string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.state.Planned++
	switch {
	case transfer:
		b.state.Started++
		b.state.Transfers++
	case started:
		b.state.Started++
	default:
		i := slices.IndexFunc(b.state.Skipped, func(skip Skip) bool { return skip.Reason == reason })
		if i < 0 {
			b.state.Skipped = append(b.state.Skipped, Skip{Reason: reason})
			i = len(b.state.Skipped) - 1
		}
		b.state.Skipped[i].Torrents++
	}
}

func (s *Service) StartBatch(req BatchRequest) (Batch, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.ctx.Err() != nil {
		return Batch{}, errShutdown
	}
	if b := s.batches[req.SourceInstanceID]; b != nil && b.snapshot().Running {
		return Batch{}, ErrBatchRunning
	}
	ctx, cancel := context.WithCancel(s.ctx)
	s.batchIDs++
	b := &batch{cancel: cancel, state: Batch{ID: s.batchIDs, SourceInstanceID: req.SourceInstanceID, TargetInstanceID: req.TargetInstanceID,
		Total: len(req.Hashes), Running: true, StartedAt: s.deps.Now()}}
	s.batches[req.SourceInstanceID] = b
	s.wg.Go(func() { s.runBatch(ctx, b, req) })
	return b.snapshot(), nil
}

func (s *Service) runBatch(ctx context.Context, b *batch, req BatchRequest) {
	defer b.cancel()
	id := b.state.ID
	log.Info().Int64("batch", id).Int("source", req.SourceInstanceID).Int("target", req.TargetInstanceID).Int("torrents", len(req.Hashes)).
		Msg("transfer: a Transfer batch started")
	allowed := Only(infohash.ParseAll(req.Hashes)...)
	moved := infohash.NewSet()
	planned := 0
	for _, raw := range req.Hashes {
		if ctx.Err() != nil {
			break
		}
		hash, _ := infohash.Parse(raw)
		if !hash.IsZero() && moved.Has(hash) {
			b.count(true, false, "")
			planned++
			continue
		}
		if !hash.IsZero() && s.deps.Store.IsClaimed(req.SourceInstanceID, hash) {
			s.skip(b, raw, ErrClaimed)
			planned++
			continue
		}
		one := req.Request
		one.Hash = raw
		if one.LeaveCrossSeeds {
			one.Allowed = allowed
		}
		plan, err := s.start(ctx, one)
		if _, refused := errors.AsType[*RefusalError](err); err != nil && !refused && !errors.Is(err, ErrClaimed) && ctx.Err() == nil {
			plan, err = s.start(ctx, one)
		}
		if err != nil && ctx.Err() != nil {
			break
		}
		planned++
		if err != nil {
			s.skip(b, raw, err)
			continue
		}
		for _, src := range plan.group {
			for _, member := range infohash.ParseAll([]string{src.torrent.Hash, src.torrent.InfohashV1, src.torrent.InfohashV2}) {
				if !member.IsZero() {
					moved.Add(member)
				}
			}
		}
		b.count(true, true, "")
	}

	b.mu.Lock()
	b.state.Running = false
	b.state.EndedAt = s.deps.Now()
	state := b.state
	b.mu.Unlock()
	if rest := req.Hashes[planned:]; len(rest) > 0 {
		log.Warn().Int64("batch", id).Int("source", req.SourceInstanceID).Strs("hashes", rest).Bool("stopped", state.Stopped).
			Msg("transfer: the Transfer batch ended before it planned these torrents")
	}
	log.Info().Int64("batch", id).Int("planned", state.Planned).Int("started", state.Started).Int("transfers", state.Transfers).
		Int("skipped", state.Planned-state.Started).Msg("transfer: a Transfer batch ended")
}

func (s *Service) skip(b *batch, hash string, err error) {
	reason := skipReason(err)
	if _, refused := errors.AsType[*RefusalError](err); !refused && !errors.Is(err, ErrClaimed) {
		log.Error().Err(err).Int64("batch", b.state.ID).Str("hash", hash).Msg("transfer: the Transfer batch cannot plan a torrent")
	} else {
		log.Info().Int64("batch", b.state.ID).Str("hash", hash).Str("reason", err.Error()).Msg("transfer: the Transfer batch skipped a torrent")
	}
	b.count(false, false, reason)
}

func skipReason(err error) string {
	refusal, refused := errors.AsType[*RefusalError](err)
	switch {
	case errors.Is(err, ErrClaimed):
		return reasonHeld
	case errors.Is(err, ErrMoving):
		return reasonMoving
	case errors.Is(err, errIncomplete):
		return reasonNotReady
	case refused:
		return refusal.Reason
	}
	return err.Error()
}

func (s *Service) Batches() []Batch {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Batch, 0, len(s.batches))
	for _, b := range s.batches {
		out = append(out, b.snapshot())
	}
	slices.SortFunc(out, func(a, b Batch) int { return cmp.Compare(a.ID, b.ID) })
	return out
}

func (s *Service) batch(id int64) *batch {
	for _, b := range s.batches {
		if b.state.ID == id {
			return b
		}
	}
	return nil
}

func (s *Service) StopBatch(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.batch(id)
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
	b := s.batch(id)
	switch {
	case b == nil:
		return ErrBatchNotFound
	case b.snapshot().Running:
		return ErrBatchPlanning
	}
	delete(s.batches, b.state.SourceInstanceID)
	return nil
}

type BatchSummary struct {
	Torrents     int
	Bytes        int64
	Way          Way
	Free         int64
	FreeKnown    bool
	NoFileAccess bool
}

func (s *Service) BatchSummary(ctx context.Context, req BatchRequest) (*BatchSummary, error) {
	if req.SourceInstanceID == req.TargetInstanceID {
		return nil, refuse("The Transfer source and the Transfer target are the same instance.")
	}
	source, err := s.instance(ctx, req.SourceInstanceID)
	if err != nil {
		return nil, err
	}
	target, err := s.instance(ctx, req.TargetInstanceID)
	if err != nil {
		return nil, err
	}
	for _, inst := range []*models.Instance{source, target} {
		if err := s.supported(ctx, inst); err != nil {
			return nil, err
		}
	}
	way, err := checkWay(source, target, req.Options.ForcedWay)
	if err != nil {
		return nil, err
	}
	torrents, err := s.deps.Sync.GetTorrentRefs(ctx, source.ID, qbittorrent.TorrentRefFilter{Hashes: infohash.ParseAll(req.Hashes), WithHelperTorrents: true})
	if err != nil {
		return nil, fmt.Errorf("read the torrents of %s: %w", source.Name, err)
	}
	summary := &BatchSummary{Torrents: len(torrents), Way: way, NoFileAccess: models.FilesystemAccessMode(target) == models.FilesystemModeNone}
	var ok bool
	if summary.Bytes, ok = s.deps.Sync.UniqueSizeOf(source.ID, torrents); !ok {
		for _, t := range torrents {
			summary.Bytes += t.Size
		}
	}

	targetFiles, err := s.deps.Files.GetBackend(ctx, target.ID)
	if err != nil {
		return nil, fmt.Errorf("read the files of %s: %w", target.Name, err)
	}
	dir := req.Placement.SavePath.Value()
	if d := pathsOf(target, targetFiles, dir); dir == "" || !d.IsAbs(dir) {
		prefs, err := s.deps.Sync.GetAppPreferences(ctx, target.ID)
		if err != nil {
			return nil, fmt.Errorf("read the default save path of %s: %w", target.Name, err)
		}
		dir = prefs.SavePath
	}
	d := pathsOf(target, targetFiles, dir)
	summary.Free, summary.FreeKnown = s.freeAt(ctx, target, targetFiles, d, d.Clean(dir))
	return summary, nil
}
