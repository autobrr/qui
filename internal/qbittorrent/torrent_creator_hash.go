// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package qbittorrent

import (
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"math/bits"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/autobrr/go-torrent/bencode"
	"github.com/autobrr/go-torrent/metainfo"
	mkbrr "github.com/autobrr/mkbrr/torrent"

	"github.com/autobrr/qui/pkg/infohash"
)

type creatorTarget struct {
	url    string
	source string
}

func (p CreatorParams) targets() []creatorTarget {
	targets := make([]creatorTarget, 0, len(p.Trackers))
	for i, announce := range p.Trackers {
		source := p.Source
		if len(p.TrackerTargets) > 0 && p.TrackerTargets[i].Source != nil {
			source = *p.TrackerTargets[i].Source
		}
		targets = append(targets, creatorTarget{url: announce, source: source})
	}
	return targets
}

func (p CreatorParams) checkLocal() error {
	for segment := range strings.SplitSeq(filepath.ToSlash(p.SourcePath), "/") {
		if segment == ".." {
			return fmt.Errorf("%w: use a sourcePath without parent-directory segments", ErrInvalidCreatorParams)
		}
	}
	if p.TorrentFilePath != "" && !filepath.IsAbs(p.TorrentFilePath) {
		return fmt.Errorf("%w: torrentFilePath must be absolute on the qui host", ErrInvalidCreatorParams)
	}
	if p.Name != "" && !creatorName(p.Name) {
		return fmt.Errorf("%w: name must be a single filename", ErrInvalidCreatorParams)
	}
	for _, tracker := range p.Trackers {
		if trackerHost(tracker) == "" {
			return fmt.Errorf("%w: trackers must contain valid announce URLs", ErrInvalidCreatorParams)
		}
	}
	if slices.ContainsFunc(slices.Concat(p.IncludePatterns, p.ExcludePatterns), splitsPattern) {
		return fmt.Errorf("%w: enter one file pattern per entry, and use ? to match a comma in a filename", ErrInvalidCreatorParams)
	}
	for _, size := range []int{p.PieceSize, p.MaxPieceLength} {
		if size != 0 && (size < 1<<14 || size > 1<<27 || size&(size-1) != 0) {
			return fmt.Errorf("%w: piece lengths must be powers of two between 16 KiB and 128 MiB", ErrInvalidCreatorParams)
		}
	}
	if len(p.Trackers) == 0 && (p.PieceSize == 1<<14 || p.MaxPieceLength == 1<<14) {
		return fmt.Errorf("%w: without trackers, use a piece size and maximum of at least 32 KiB, or leave them automatic", ErrInvalidCreatorParams)
	}
	if p.MaxPieceLength != 0 && p.PieceSize > p.MaxPieceLength {
		return fmt.Errorf("%w: pieceSize exceeds maxPieceLength", ErrInvalidCreatorParams)
	}
	return nil
}

func splitsPattern(pattern string) bool {
	depth := 0
	for _, r := range pattern {
		switch r {
		case '{':
			depth++
		case '}':
			depth--
		case ',':
			if depth <= 0 {
				return true
			}
		}
	}
	return false
}

func creatorName(name string) bool {
	return name != "" && name != "." && name != ".." && !strings.ContainsAny(name, "/\\:\x00")
}

func creatorExponent(size int) *uint {
	if size == 0 {
		return nil
	}
	return new(uint(bits.TrailingZeros(uint(size))))
}

type creatorPlan struct {
	options     mkbrr.CreateOptions
	contentSize int64
	size        int64
	limit       uint64
}

func creatorPlans(ctx context.Context, p CreatorParams, reusable map[uint]metainfo.Info) ([]creatorPlan, error) {
	opts := mkbrr.CreateOptions{
		Path: p.SourcePath, Name: p.Name, Comment: p.Comment, Source: p.Source,
		IsPrivate: p.Private, WebSeeds: p.URLSeeds, IncludePatterns: p.IncludePatterns,
		ExcludePatterns: p.ExcludePatterns, Entropy: p.Entropy, NoDate: p.NoDate,
		NoCreator: p.NoCreator, Version: "1.30.0", Quiet: true,
		PieceLengthExp: creatorExponent(p.PieceSize), MaxPieceLength: creatorExponent(p.MaxPieceLength),
	}
	targets := p.targets()
	if len(targets) == 0 {
		plan, err := planCreatorTorrent(ctx, opts, opts)
		if err == nil && p.PieceSize == 0 {
			plan.options.PieceLengthExp = &fewestCreatorLengths([]creatorPlan{plan}, reusable, func(_ int, exp uint) bool {
				return opts.MaxPieceLength == nil || exp <= *opts.MaxPieceLength
			})[0]
		}
		return []creatorPlan{plan}, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	walk := opts
	walk.PieceLengthExp, walk.MaxPieceLength, walk.Source = nil, nil, ""
	source, err := mkbrr.PlanCreate(walk)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errCreatorPlan, err)
	}
	planOn, err := creatorStandIn(source, p.Private)
	defer os.Remove(planOn.Path)
	if err != nil {
		planOn = opts
	}

	individual := make([]creatorPlan, len(targets))
	tried := make([]map[uint]creatorPlan, len(targets))
	sameSource := true
	for i := range targets {
		t := &targets[i]
		if t.source == "" && (len(p.TrackerTargets) == 0 || p.TrackerTargets[i].Source == nil) {
			settings := mkbrr.CreateSettings{TrackerURLs: []string{strings.ToLower(trackerHost(t.url))}}
			resolved, err := mkbrr.ResolveCreateOptions(mkbrr.CreateOverrides{CreateSettings: settings}, nil)
			if err != nil {
				return nil, fmt.Errorf("could not resolve the tracker creation settings: %w", err)
			}
			t.source = resolved.Source
		}
		site := opts
		site.Source = t.source
		site.TrackerURLs = []string{t.url}
		plan, err := planCreatorTorrent(ctx, site, planOn)
		if err != nil {
			return nil, fmt.Errorf("no compatible piece length for %s with these creation options: %w", trackerHost(t.url), err)
		}
		sameSource = sameSource && t.source == targets[0].source
		individual[i] = plan
		tried[i] = map[uint]creatorPlan{*plan.options.PieceLengthExp: plan}
	}
	fits := func(i int, exp uint) bool {
		plan, found := tried[i][exp]
		if !found {
			site := individual[i].options
			site.PieceLengthExp = &exp
			plan, _ = planCreatorTorrent(ctx, site, planOn)
			tried[i][exp] = plan
		}
		return plan.options.PieceLengthExp != nil
	}
	if len(targets) > 1 && p.TrackerMode != "individual" && sameSource {
		if plan, ok := sharedCreatorPlan(ctx, opts, planOn, p.Trackers, individual, reusable, fits); ok {
			return []creatorPlan{plan}, nil
		}
	}
	if p.PieceSize == 0 {
		for i, exp := range fewestCreatorLengths(individual, reusable, fits) {
			individual[i] = tried[i][exp]
		}
	}
	return individual, nil
}

func sharedCreatorPlan(ctx context.Context, opts, planOn mkbrr.CreateOptions, trackers []string, sites []creatorPlan, reusable map[uint]metainfo.Info, fits func(int, uint) bool) (creatorPlan, bool) {
	opts.TrackerURLs = trackers
	opts.Source = sites[0].options.Source
	first, last := uint(14), uint(27)
	if opts.PieceLengthExp != nil {
		first, last = *opts.PieceLengthExp, *opts.PieceLengthExp
	}
	type candidate struct {
		exp             uint
		reads, distance int
	}
	candidates := make([]candidate, 0, last-first+1)
	for exp := last; exp >= first; exp-- {
		choice := candidate{exp: exp}
		if _, ok := reusable[exp]; !ok {
			choice.reads = 1
		}
		for _, site := range sites {
			own := *site.options.PieceLengthExp
			choice.distance += int(max(exp, own) - min(exp, own))
		}
		candidates = append(candidates, choice)
	}
	slices.SortStableFunc(candidates, func(a, b candidate) int {
		return cmp.Or(cmp.Compare(a.reads, b.reads), cmp.Compare(a.distance, b.distance))
	})
	strictest := uint64(0)
	for _, site := range sites {
		if site.limit > 0 && (strictest == 0 || site.limit < strictest) {
			strictest = site.limit
		}
	}
	for _, candidate := range candidates {
		exp := candidate.exp
		opts.PieceLengthExp = &exp
		plan, err := planCreatorTorrent(ctx, opts, planOn)
		if err != nil || (strictest > 0 && plan.size > int64(strictest)) {
			continue
		}
		accepted := 1
		for accepted < len(sites) && fits(accepted, exp) {
			accepted++
		}
		if accepted == len(sites) {
			plan.limit = strictest
			return plan, true
		}
	}
	return creatorPlan{}, false
}

func assignCreatorLengths(sites []creatorPlan, reusable map[uint]metainfo.Info, set uint, fits func(int, uint) bool) ([]uint, int) {
	chosen, total := make([]uint, len(sites)), 0
	for i, site := range sites {
		best := math.MaxInt
		for exp := uint(27); exp >= 14; exp-- {
			if set&(1<<exp) == 0 {
				continue
			}
			own := *site.options.PieceLengthExp
			cost := int(max(exp, own) - min(exp, own))
			if _, ok := reusable[exp]; !ok {
				cost += 14 * len(sites)
			}
			if cost < best && fits(i, exp) {
				chosen[i], best = exp, cost
			}
		}
		if best == math.MaxInt {
			return nil, best
		}
		total += best
	}
	return chosen, total
}

func fewestCreatorLengths(sites []creatorPlan, reusable map[uint]metainfo.Info, fits func(int, uint) bool) []uint {
	ideal := func(set uint) int {
		_, cost := assignCreatorLengths(sites, reusable, set, func(int, uint) bool { return true })
		return cost
	}

	existing := uint(0)
	for exp := range reusable {
		existing |= 1 << exp
	}
	for count := 0; count <= 14; count++ {
		var sets []uint
		for set := uint(1 << 28); set > 0; {
			set -= 1 << 14
			if set&existing == 0 && bits.OnesCount(set) == count {
				sets = append(sets, set|existing)
			}
		}
		slices.SortStableFunc(sets, func(a, b uint) int { return cmp.Compare(ideal(a), ideal(b)) })
		var best []uint
		lowest := math.MaxInt
		for _, set := range sets {
			if ideal(set) >= lowest {
				break
			}
			if chosen, cost := assignCreatorLengths(sites, reusable, set, fits); cost < lowest {
				best, lowest = chosen, cost
			}
		}
		if best != nil {
			return best
		}
	}
	return nil
}

var errCreatorPlan = errors.New("could not plan the torrent from this source and the selected creation options")

func creatorStandIn(source *mkbrr.CreatePlan, private bool) (mkbrr.CreateOptions, error) {
	file, err := os.CreateTemp("", "qui-creator-*")
	if err != nil {
		return mkbrr.CreateOptions{}, err
	}
	standIn := mkbrr.CreateOptions{Path: file.Name(), Name: "x", IsPrivate: private, NoDate: true, NoCreator: true}
	err = markSparse(file)
	if err == nil {
		err = file.Truncate(source.ContentSize)
	}
	if err = errors.Join(err, file.Close()); err != nil {
		return standIn, err
	}
	plan, err := mkbrr.PlanCreate(standIn)
	if err != nil {
		return standIn, err
	}
	encodedComment := int(source.PredictedTorrentSize) - int(plan.PredictedTorrentSize) - len("7:comment:")
	digits := len(strconv.Itoa(encodedComment))
	if encodedComment <= digits {
		return standIn, errors.New("the source torrent is too small for a stand-in")
	}
	standIn.Comment = strings.Repeat("x", encodedComment-digits)
	if len(strconv.Itoa(len(standIn.Comment))) < digits {
		standIn.Name += "x"
	}
	plan, err = mkbrr.PlanCreate(standIn)
	if err == nil && (plan.ContentSize != source.ContentSize || plan.PredictedTorrentSize != source.PredictedTorrentSize) {
		err = errors.New("the stand-in does not have the sizes of the source")
	}
	return standIn, err
}

func planCreatorTorrent(ctx context.Context, opts, planOn mkbrr.CreateOptions) (creatorPlan, error) {
	if err := ctx.Err(); err != nil {
		return creatorPlan{}, err
	}
	rulesOptions := planOn
	rulesOptions.Source, rulesOptions.PieceLengthExp, rulesOptions.MaxPieceLength = opts.Source, opts.PieceLengthExp, opts.MaxPieceLength
	rulesOptions.TrackerURLs = creatorRuleURLs(opts.TrackerURLs)
	plan, err := mkbrr.PlanCreate(rulesOptions)
	if err != nil && opts.MaxPieceLength != nil && opts.PieceLengthExp == nil {
		rulesOptions.MaxPieceLength = nil
		plan, err = mkbrr.PlanCreate(rulesOptions)
	}
	if err != nil {
		return creatorPlan{}, fmt.Errorf("%w: %w", errCreatorPlan, err)
	}
	if (opts.PieceLengthExp != nil && plan.PieceLengthExponent != *opts.PieceLengthExp) ||
		(opts.MaxPieceLength != nil && plan.PieceLengthExponent > *opts.MaxPieceLength) {
		return creatorPlan{}, errors.New("requested piece length does not fit the tracker rules")
	}
	opts.PieceLengthExp = &plan.PieceLengthExponent
	return creatorPlan{options: opts, contentSize: plan.ContentSize, size: int64(plan.PredictedTorrentSize), limit: plan.TrackerSizeLimit}, nil
}

func creatorRuleURLs(urls []string) []string {
	keys := make([]string, len(urls))
	for i, u := range urls {
		host := strings.Map(func(r rune) rune {
			if r >= 'A' && r <= 'Z' {
				return r + ('a' - 'A')
			}
			return r
		}, trackerHost(u))
		keys[i] = host + strings.Repeat("/", len(u)-len(host))
	}
	return keys
}

func (sm *SyncManager) createLocalTorrent(ctx context.Context, job *localCreation) ([]CreatorArtifact, [][]byte, []CreatorWarning, error) {
	fail := func(err error) ([]CreatorArtifact, [][]byte, []CreatorWarning, error) {
		return nil, nil, nil, err
	}
	p := job.params
	if _, err := sm.creatorInstance(ctx, job.instanceID); err != nil {
		return fail(fmt.Errorf("the selected instance is unavailable: %w", err))
	}
	phase := func(name string) {
		sm.torrentCreator.mu.Lock()
		defer sm.torrentCreator.mu.Unlock()
		job.status.Phase = name
	}
	phase("scanning")
	content, err := readCreatorContent(ctx, p)
	if err != nil {
		return fail(fmt.Errorf("could not read the source files on the qui host: %w", err))
	}
	if p.Name == "" && !creatorName(filepath.Base(filepath.Clean(p.SourcePath))) {
		return fail(errors.New("set a torrent name for this source path"))
	}
	phase("matching")
	reusable := sm.creatorReuse(ctx, job.instanceID, job.allowInstance, p, content)
	phase("planning")
	plans, err := creatorPlans(ctx, p, reusable)
	if err != nil {
		return fail(err)
	}

	// Piece hashes give a lower bound even when the plan's metadata or final piece length differs.
	var minimum int64
	for _, plan := range plans {
		pieceSize := int64(1) << *plan.options.PieceLengthExp
		pieces := (plan.contentSize-1)/pieceSize + 1
		minimum += pieces * metainfo.HashSize
		if minimum > creatorArtifactBudget {
			return fail(errCreatorTaskTooLarge)
		}
	}
	c := &sm.torrentCreator
	if minimum > int64(c.availableArtifactBytes()) {
		return fail(errCreatorStorageFull)
	}

	artifacts := make([]CreatorArtifact, 0, len(plans))
	files := make([][]byte, 0, len(plans))
	hashes := make([]infohash.Hash, 0, len(plans))
	unread := make(map[uint]bool)
	for _, plan := range plans {
		if _, found := reusable[*plan.options.PieceLengthExp]; !found {
			unread[*plan.options.PieceLengthExp] = true
		}
	}
	passes := len(unread)
	bases := make(map[uint]*metainfo.MetaInfo)
	// ponytail: one worker owns the in-progress bytes and only deletions can change
	// retained bytes while it runs. Parallel workers would need shared reservations.
	encoded := 0
	for i, plan := range plans {
		opts := plan.options
		exp := *opts.PieceLengthExp
		artifact := CreatorArtifact{Index: i, PieceSize: 1 << exp}
		for _, announce := range opts.TrackerURLs {
			artifact.TrackerHosts = append(artifact.TrackerHosts, trackerHost(announce))
		}
		info, reused := reusable[exp]
		artifact.Reused = reused
		base := bases[exp]
		if base == nil && reused {
			base, err = creatorMetainfo(info, opts)
			if err != nil {
				return fail(fmt.Errorf("could not reuse the existing torrent: %w", err))
			}
		} else if base == nil {
			phase("hashing")
			pass := passes - len(unread)
			opts.ProgressCallback = func(completed, total int, _ float64) {
				if total > 0 {
					sm.torrentCreator.mu.Lock()
					job.status.Progress = min(99, (float64(pass)+float64(completed)/float64(total))*100/float64(passes))
					sm.torrentCreator.mu.Unlock()
				}
			}
			fresh := opts
			fresh.TrackerURLs = creatorRuleURLs(opts.TrackerURLs)
			created, err := mkbrr.CreateTorrentContext(ctx, fresh)
			if err != nil {
				return fail(fmt.Errorf("could not hash the source files on the qui host: %w", err))
			}
			base = created.MetaInfo
			delete(unread, exp)
		}
		bases[exp] = base
		data, hash, err := encodeCreatorVariant(base, opts, plan.limit, creatorArtifactBudget-encoded, c.availableArtifactBytes()-encoded)
		if err != nil {
			return fail(err)
		}
		encoded += len(data)
		artifacts = append(artifacts, artifact)
		files = append(files, data)
		hashes = append(hashes, hash)
	}

	phase("finishing")
	latest, err := readCreatorContent(ctx, p)
	if err != nil {
		return fail(fmt.Errorf("could not recheck the source files on the qui host: %w", err))
	}
	if !content.sameFiles(latest) {
		return fail(errors.New("source files changed during torrent creation"))
	}
	if err := ctx.Err(); err != nil {
		return fail(err)
	}
	warnings := sm.publishCreatorResults(ctx, job, content.root.IsDir(), artifacts, files, hashes)
	return artifacts, files, warnings, nil
}

func creatorMetainfo(info metainfo.Info, opts mkbrr.CreateOptions) (*metainfo.MetaInfo, error) {
	clean := metainfo.Info{
		Name: cmp.Or(opts.Name, filepath.Base(filepath.Clean(opts.Path))), PieceLength: info.PieceLength,
		Pieces: info.Pieces, Length: info.Length, Private: &opts.IsPrivate,
	}
	for _, file := range info.Files {
		clean.Files = append(clean.Files, metainfo.FileInfo{Path: file.Path, Length: file.Length})
	}
	raw, err := bencode.Marshal(&clean)
	if err != nil {
		return nil, err
	}
	mi := &metainfo.MetaInfo{InfoBytes: raw, Comment: opts.Comment, UrlList: opts.WebSeeds}
	if !opts.NoDate {
		mi.CreationDate = time.Now().Unix()
	}
	if !opts.NoCreator {
		mi.CreatedBy = "mkbrr/" + opts.Version + " (https://github.com/autobrr/mkbrr)"
	}
	return mi, nil
}

func encodeCreatorVariant(base *metainfo.MetaInfo, opts mkbrr.CreateOptions, trackerLimit uint64, taskSpace, available int) ([]byte, infohash.Hash, error) {
	mi := *base
	mi.Announce, mi.AnnounceList = "", nil
	if len(opts.TrackerURLs) > 0 {
		mi.Announce = opts.TrackerURLs[0]
		if len(opts.TrackerURLs) > 1 {
			mi.AnnounceList = make(metainfo.AnnounceList, len(opts.TrackerURLs))
			for i, announce := range opts.TrackerURLs {
				mi.AnnounceList[i] = []string{announce}
			}
		}
	}
	info, err := mi.UnmarshalInfo()
	if err != nil {
		return nil, infohash.Hash{}, fmt.Errorf("could not encode the tracker torrent: %w", err)
	}
	info.Source = opts.Source
	wire := struct {
		metainfo.Info
		Entropy string `bencode:"entropy,omitempty"`
	}{Info: info}
	if opts.Entropy {
		var entropy [32]byte
		rand.Read(entropy[:])
		wire.Entropy = hex.EncodeToString(entropy[:])
	}
	mi.InfoBytes, err = marshalCreatorArtifact(wire, taskSpace, available)
	if err != nil {
		return nil, infohash.Hash{}, fmt.Errorf("could not encode the tracker torrent: %w", err)
	}
	data, err := marshalCreatorArtifact(&mi, taskSpace, available)
	if err != nil {
		return nil, infohash.Hash{}, fmt.Errorf("could not encode the tracker torrent: %w", err)
	}
	if trackerLimit > 0 && uint64(len(data)) > trackerLimit {
		return nil, infohash.Hash{}, errors.New("created torrent exceeds the tracker size limit")
	}
	hash, _ := infohash.Parse(mi.HashInfoBytes().String())
	return data, hash, nil
}

type creatorEncodingSpace int

func (space *creatorEncodingSpace) Write(p []byte) (int, error) {
	if len(p) > int(*space) {
		return 0, errCreatorTaskTooLarge
	}
	*space -= creatorEncodingSpace(len(p))
	return len(p), nil
}

func marshalCreatorArtifact(value any, taskSpace, available int) ([]byte, error) {
	// Measure before allocating so the retained slice has exactly the charged capacity.
	space := creatorEncodingSpace(taskSpace)
	if err := bencode.NewEncoder(&space).Encode(value); err != nil {
		return nil, err
	}
	size := taskSpace - int(space)
	if size > available {
		return nil, errCreatorStorageFull
	}
	output := bytes.NewBuffer(make([]byte, 0, size))
	if err := bencode.NewEncoder(output).Encode(value); err != nil {
		return nil, err
	}
	return output.Bytes(), nil
}
