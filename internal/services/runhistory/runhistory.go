// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package runhistory

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/dbinterface"
	"github.com/autobrr/qui/internal/models/runresultstore"
	"github.com/autobrr/qui/internal/services/activity"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/pkg/redact"
)

type Kind string

const (
	RSS     Kind = "rss"
	Library Kind = "library"
)

func (k Kind) store() runresultstore.Kind {
	return runresultstore.Kind(k)
}

const (
	KeepFor          = 7 * 24 * time.Hour
	keepNewest       = 10
	DefaultPageLimit = 100
	MaxPageLimit     = 200
	batchSize        = 100
	flushEvery       = time.Second
)

type History struct {
	store     *runresultstore.Store
	publisher activity.Publisher
}

func New(db dbinterface.Querier, publisher activity.Publisher) *History {
	if publisher == nil {
		publisher = activity.NopPublisher{}
	}
	return &History{store: runresultstore.New(db), publisher: publisher}
}

func liveID(kind Kind, runID int64) string {
	return string(kind) + ":" + strconv.FormatInt(runID, 10)
}

type Result struct {
	Recheck               *Recheck
	Reason                runresult.Reason
	ReleaseTitle          string
	IndexerName           string
	TorrentHash           string
	TorrentName           string
	InstanceID            int
	InstanceName          string
	CrossSeedInstanceID   int
	CrossSeedInstanceName string
	Detail                string
	At                    time.Time
}

type Recorder struct {
	rechecks *recheckWriter
	kind     Kind
	runID    int64
	save     func(context.Context, []runresultstore.Row) error
	prune    func(context.Context) error
	publish  func()
	rowFacts func(context.Context, ClassCounts) error
	bySource bool

	mu           sync.Mutex
	seq          int64
	pending      []runresultstore.Row
	saved        ClassCounts
	timer        *time.Timer
	flushCtx     context.Context
	failing      bool
	factsFailing bool
	unpublished  bool
	closed       bool
}

func (h *History) Record(kind Kind, runID int64) *Recorder {
	return &Recorder{
		rechecks: &recheckWriter{history: h, kind: kind, runID: runID},
		kind:     kind,
		runID:    runID,
		save: func(ctx context.Context, rows []runresultstore.Row) error {
			return h.store.Append(ctx, kind.store(), runID, rows)
		},
		prune: func(ctx context.Context) error { return h.Prune(ctx, kind) },
		publish: func() {
			h.publisher.Publish(activity.Event{Kind: activity.KindRunResults, ResourceID: liveID(kind, runID)})
		},
	}
}

func (h *History) RecordBySource(runID int64, checkpoint runresultstore.Checkpoint) *Recorder {
	r := h.Record(Library, runID)
	r.bySource = true
	r.save = func(ctx context.Context, rows []runresultstore.Row) error {
		return h.store.AppendBySource(ctx, runID, rows, checkpoint)
	}
	return r.WithRowFacts(func(context.Context, ClassCounts) error { return nil })
}

func (r *Recorder) WithRowFacts(save func(context.Context, ClassCounts) error) *Recorder {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.rowFacts = save
	return r
}

func (r *Recorder) Progressed(ctx context.Context) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || r.rowFacts == nil {
		return
	}
	r.flushCtx = context.WithoutCancel(ctx)
	r.unpublished = true
	r.armTimer()
}

func (r *Recorder) Add(ctx context.Context, results ...Result) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return
	}
	now := time.Now()
	for _, result := range results {
		r.seq++
		row := runresultstore.Row{
			Seq:                   r.seq,
			Class:                 string(result.Reason.Class()),
			Reason:                result.Reason.Code(),
			ReleaseTitle:          storable(result.ReleaseTitle),
			IndexerName:           storable(result.IndexerName),
			TorrentHash:           storable(result.TorrentHash),
			TorrentName:           storable(result.TorrentName),
			InstanceID:            result.InstanceID,
			InstanceName:          storable(result.InstanceName),
			CrossSeedInstanceID:   result.CrossSeedInstanceID,
			CrossSeedInstanceName: storable(result.CrossSeedInstanceName),
			Detail:                storable(redact.StripURLs(result.Detail)),
			CreatedAt:             cmp.Or(result.At, now),
		}
		if result.Recheck != nil && result.Reason.Class() == runresult.ClassAdded {
			result.Recheck.attach(r, &row)
		}
		r.pending = append(r.pending, row)
	}
	r.flushCtx = context.WithoutCancel(ctx)
	if len(r.pending) >= batchSize && !r.failing && !r.bySource {
		r.flush(ctx)
	}
	r.armTimer()
}

func (r *Recorder) Commit(ctx context.Context) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.closed {
		r.flush(ctx)
	}
	return !r.unsaved()
}

func (r *Recorder) unsaved() bool {
	return len(r.pending) > 0 || r.bySource && r.failing
}

func (r *Recorder) armTimer() {
	if (len(r.pending) > 0 && !r.bySource || r.unpublished) && r.timer == nil {
		r.timer = time.AfterFunc(flushEvery, r.flushOnTimer)
	}
}

func (r *Recorder) flushOnTimer() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.timer = nil
	if r.closed {
		return
	}
	if !r.bySource {
		r.flush(r.flushCtx)
	}
	r.announce(r.flushCtx)
	r.armTimer()
}

func (r *Recorder) announce(ctx context.Context) {
	if !r.unpublished {
		return
	}
	r.unpublished = false
	if r.rowFacts != nil {
		err := r.rowFacts(ctx, r.saved)
		if err != nil && !r.factsFailing {
			log.Warn().Err(err).Str("kind", string(r.kind)).Int64("runID", r.runID).Msg("Failed to save the progress of a run, will retry with the next results")
		}
		r.factsFailing = err != nil
		r.unpublished = r.factsFailing
	}
	r.publish()
}

func storable(text string) string {
	return strings.ReplaceAll(strings.ToValidUTF8(text, "\uFFFD"), "\x00", "")
}

func (r *Recorder) flush(ctx context.Context) {
	if len(r.pending) == 0 && !r.bySource {
		return
	}
	if err := r.save(ctx, r.pending); err != nil {
		if !r.failing {
			log.Warn().Err(err).Str("kind", string(r.kind)).Int64("runID", r.runID).Int("results", len(r.pending)).Msg("Failed to save run results, will retry")
		}
		r.failing = true
		return
	}
	for _, row := range r.pending {
		r.saved.add(storedClass(row.Class), 1)
	}
	r.failing = false
	r.unpublished = true
	r.pending = r.pending[:0]
}

var lastSaveRetryWaits = []time.Duration{250 * time.Millisecond, time.Second, 4 * time.Second}

func (r *Recorder) Close(ctx context.Context) {
	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		return
	}
	r.closed = true
	if r.timer != nil {
		r.timer.Stop()
		r.timer = nil
	}
	r.flush(ctx)
	for _, wait := range lastSaveRetryWaits {
		if !r.unsaved() || !sleep(ctx, wait) {
			break
		}
		r.flush(ctx)
	}
	if r.unsaved() {
		log.Error().Str("kind", string(r.kind)).Int64("runID", r.runID).Int("results", len(r.pending)).Msg("Run results were not saved")
	}
	r.announce(ctx)
	for _, wait := range lastSaveRetryWaits {
		if !r.factsFailing || !sleep(ctx, wait) {
			break
		}
		r.announce(ctx)
	}
	r.mu.Unlock()

	if err := r.prune(ctx); err != nil {
		log.Warn().Err(err).Str("kind", string(r.kind)).Msg("Failed to prune run history")
	}
}

func sleep(ctx context.Context, wait time.Duration) bool {
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func (h *History) Prune(ctx context.Context, kind Kind) error {
	runs, err := h.store.Runs(ctx, kind.store())
	if err != nil {
		return err
	}
	drop, dropSkipped := retention(runs, time.Now())
	return h.store.Prune(ctx, kind.store(), drop, dropSkipped)
}

func retention(runs []runresultstore.RunRef, now time.Time) (drop, dropSkipped []int64) {
	groups := make(map[int64][]runresultstore.RunRef)
	startedAt := make(map[int64]time.Time)
	for _, run := range runs {
		startedAt[run.ID] = run.StartedAt
		if run.Group != 0 {
			groups[run.Group] = append(groups[run.Group], run)
		}
	}
	newest := make(map[int64]bool)
	for _, group := range groups {
		slices.SortFunc(group, func(a, b runresultstore.RunRef) int {
			if c := b.StartedAt.Compare(a.StartedAt); c != 0 {
				return c
			}
			return cmp.Compare(b.ID, a.ID)
		})
		for _, run := range group[:min(len(group), keepNewest)] {
			newest[run.ID] = true
		}
	}
	cutoff := now.Add(-KeepFor)
	for id, started := range startedAt {
		switch {
		case newest[id]:
		case started.Before(cutoff):
			drop = append(drop, id)
		default:
			dropSkipped = append(dropSkipped, id)
		}
	}
	slices.Sort(drop)
	slices.Sort(dropSkipped)
	return drop, dropSkipped
}

type ClassCounts struct {
	Added    int `json:"added"`
	Exists   int `json:"exists"`
	Skipped  int `json:"skipped"`
	Stranded int `json:"stranded"`
	Failed   int `json:"failed"`
}

func (c *ClassCounts) add(class runresult.Class, n int) {
	switch class {
	case runresult.ClassAdded:
		c.Added += n
	case runresult.ClassExists:
		c.Exists += n
	case runresult.ClassSkipped:
		c.Skipped += n
	case runresult.ClassStranded:
		c.Stranded += n
	case runresult.ClassFailed:
		c.Failed += n
	}
}

func (c ClassCounts) total() int {
	return c.Added + c.Exists + c.Skipped + c.Stranded + c.Failed
}

type ReasonCounts map[runresult.Class]map[string]int

type RunCounts struct {
	RecheckCounts map[string]int `json:"recheckCounts,omitempty"`
	Counts        ClassCounts    `json:"counts"`
	ReasonCounts  ReasonCounts   `json:"reasonCounts"`
}

func (c *RunCounts) add(counts []runresultstore.ReasonCount) {
	if c.ReasonCounts == nil {
		c.ReasonCounts = ReasonCounts{}
	}
	for _, reason := range counts {
		class := storedClass(reason.Class)
		c.Counts.add(class, reason.Count)
		if c.ReasonCounts[class] == nil {
			c.ReasonCounts[class] = map[string]int{}
		}
		c.ReasonCounts[class][reason.Reason] += reason.Count
	}
}

func (h *History) RunCounts(ctx context.Context, kind Kind, runIDs []int64) (map[int64]RunCounts, error) {
	counts, err := h.store.Counts(ctx, kind.store(), runIDs)
	if err != nil {
		return nil, err
	}
	out := make(map[int64]RunCounts, len(runIDs))
	for _, runID := range runIDs {
		out[runID] = runCounts(counts[runID])
	}
	return out, nil
}

func runCounts(count runresultstore.RunCounts) RunCounts {
	run := RunCounts{RecheckCounts: count.Rechecks}
	run.add(count.Reasons)
	return run
}

func (h *History) SourceCounts(ctx context.Context, runIDs []int64) (map[int64]map[int]RunCounts, error) {
	counts, err := h.store.CountsBySource(ctx, runIDs)
	if err != nil {
		return nil, err
	}
	out := make(map[int64]map[int]RunCounts, len(counts))
	for runID, sources := range counts {
		out[runID] = make(map[int]RunCounts, len(sources))
		for sourceID, count := range sources {
			out[runID][sourceID] = runCounts(count)
		}
	}
	return out, nil
}

func storedClass(value string) runresult.Class {
	if class, ok := ParseClass(value); ok {
		return class
	}
	return runresult.ClassFailed
}

func ParseClass(value string) (runresult.Class, bool) {
	switch class := runresult.Class(value); class {
	case runresult.ClassAdded, runresult.ClassExists, runresult.ClassSkipped, runresult.ClassStranded, runresult.ClassFailed:
		return class, true
	default:
		return "", false
	}
}

type Query struct {
	Class     runresult.Class
	Reason    string
	Search    string
	NamesOnly bool
	SourceID  int
	Limit     int
	Offset    int
	UpTo      int64
}

type Line struct {
	Seq                   int64             `json:"seq"`
	Class                 runresult.Class   `json:"class"`
	Reason                string            `json:"reason"`
	Title                 string            `json:"title,omitempty"`
	IndexerName           string            `json:"indexerName,omitempty"`
	TorrentHash           string            `json:"torrentHash,omitempty"`
	TorrentName           string            `json:"torrentName,omitempty"`
	InstanceID            int               `json:"instanceId,omitzero"`
	InstanceName          string            `json:"instanceName,omitempty"`
	CrossSeedInstanceID   int               `json:"crossSeedInstanceId,omitzero"`
	CrossSeedInstanceName string            `json:"crossSeedInstanceName,omitempty"`
	Detail                string            `json:"detail,omitempty"`
	Recheck               RecheckStatus     `json:"recheck,omitempty"`
	MissingBytes          int64             `json:"missingBytes,omitzero"`
	Recovery              *RecoveryEstimate `json:"recovery,omitempty"`
	At                    time.Time         `json:"at"`
}

type Page struct {
	Results         []Line       `json:"results"`
	Total           int          `json:"total"`
	ClassCounts     ClassCounts  `json:"classCounts"`
	ReasonCounts    ReasonCounts `json:"reasonCounts"`
	ResultsKept     bool         `json:"resultsKept"`
	SkippedKept     bool         `json:"skippedKept"`
	UpTo            int64        `json:"upTo"`
	NewResults      int          `json:"newResults"`
	NewReasonCounts ReasonCounts `json:"newReasonCounts"`
}

func (h *History) Results(ctx context.Context, kind Kind, runID int64, resultsKept bool, query Query) (*Page, error) {
	page := &Page{Results: []Line{}, ReasonCounts: ReasonCounts{}, NewReasonCounts: ReasonCounts{}, ResultsKept: resultsKept, SkippedKept: resultsKept}
	if !resultsKept {
		return page, nil
	}

	upTo := query.UpTo
	if upTo <= 0 {
		maxSeq, err := h.store.MaxSeq(ctx, kind.store(), runID)
		if err != nil {
			return nil, err
		}
		upTo = maxSeq
	}
	page.UpTo = upTo

	counts, err := h.store.ReasonCounts(ctx, kind.store(), runID, query.SourceID)
	if err != nil {
		return nil, err
	}
	run := RunCounts{ReasonCounts: page.ReasonCounts}
	run.add(counts)
	page.ClassCounts = run.Counts

	if run.Counts.Skipped > 0 {
		kept, err := h.store.HasMatch(ctx, kind.store(), runID, runresultstore.Filter{Class: string(runresult.ClassSkipped), SourceID: query.SourceID})
		if err != nil {
			return nil, err
		}
		page.SkippedKept = kept
	}

	if query.Search != "" {
		matching, err := h.store.MatchCounts(ctx, kind.store(), runID, runresultstore.Filter{Query: query.Search, NamesOnly: query.NamesOnly, SourceID: query.SourceID})
		if err != nil {
			return nil, err
		}
		var searched RunCounts
		searched.add(matching)
		page.ClassCounts, page.ReasonCounts = searched.Counts, searched.ReasonCounts
	}

	if upTo == 0 {
		return page, nil
	}

	filter := runresultstore.Filter{Class: string(query.Class), Reason: query.Reason, Query: query.Search, NamesOnly: query.NamesOnly, SourceID: query.SourceID, UpToSeq: upTo}
	limit := query.Limit
	if limit <= 0 {
		limit = DefaultPageLimit
	}
	limit = min(limit, MaxPageLimit)

	rows, err := h.store.Page(ctx, kind.store(), runID, filter, limit, max(query.Offset, 0))
	if err != nil {
		return nil, err
	}
	page.Results = make([]Line, len(rows))
	for i := range rows {
		page.Results[i] = lineOf(&rows[i])
	}
	if page.Total, err = h.store.Count(ctx, kind.store(), runID, filter); err != nil {
		return nil, err
	}
	filter.UpToSeq = 0
	filter.AfterSeq = upTo
	later, err := h.store.MatchCounts(ctx, kind.store(), runID, filter)
	if err != nil {
		return nil, err
	}
	fresh := RunCounts{ReasonCounts: page.NewReasonCounts}
	fresh.add(later)
	page.NewResults = fresh.Counts.total()
	return page, nil
}

func lineOf(row *runresultstore.Row) Line {
	line := Line{
		Seq:                   row.Seq,
		Class:                 storedClass(row.Class),
		Reason:                row.Reason,
		Title:                 row.ReleaseTitle,
		IndexerName:           row.IndexerName,
		TorrentHash:           row.TorrentHash,
		TorrentName:           row.TorrentName,
		InstanceID:            row.InstanceID,
		InstanceName:          row.InstanceName,
		CrossSeedInstanceID:   row.CrossSeedInstanceID,
		CrossSeedInstanceName: row.CrossSeedInstanceName,
		Detail:                row.Detail,
		At:                    row.CreatedAt,
		Recheck:               RecheckStatus(row.Recheck),
		MissingBytes:          row.MissingBytes,
	}
	if row.RecoveryEstimate != "" {
		var estimate RecoveryEstimate
		if err := json.Unmarshal([]byte(row.RecoveryEstimate), &estimate); err == nil {
			line.Recovery = &estimate
		}
	}
	if reason := runresult.Parse(row.Reason); reason.Code() == runresult.Unknown {
		line.Reason = runresult.Unknown
		line.Detail = cmp.Or(line.Detail, row.Reason)
	}
	return line
}
