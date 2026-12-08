// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/autobrr/qui/pkg/infohash"
)

type walk struct {
	j       *job
	planned *infohash.Set
	read    map[infohash.Hash]*source
	stays   []newStay
}

type newStay struct {
	hash   infohash.Hash
	name   string
	reason string
	held   bool
}

func (w *walk) member(ctx context.Context, hash infohash.Hash, name string) (*source, error) {
	planned := w.planned.Has(hash)
	if holder, held := w.j.svc.deps.Store.claimant(w.j.source.ID, hash); !planned && held && holder != w.j.rec.ID {
		w.stays = append(w.stays, newStay{hash: hash, name: name, reason: reasonHeld, held: true})
		return nil, nil
	}
	src, err := w.j.svc.readSource(ctx, w.j.source.ID, hash)
	if err != nil || src == nil {
		return nil, err
	}
	if err := src.movable(); err != nil {
		if planned {
			return nil, permanent("%v", err)
		}
		w.stays = append(w.stays, newStay{hash: hash, name: src.torrent.Name, reason: err.Error()})
		return nil, nil
	}
	w.read[hash] = src
	return src, nil
}

func (j *job) nextUp(ctx context.Context) (map[infohash.Hash]*source, error) {
	req, err := j.svc.requestOf(ctx, j.rec)
	if err != nil {
		return nil, err
	}
	req.groups, req.replanning = j.groups, j.rec.ID
	picked := j.rec.Members[0].Hash
	first, err := j.svc.readSource(ctx, j.source.ID, picked)
	switch {
	case err != nil:
		return nil, err
	case first == nil:
		return nil, sourceGone("it left the source")
	}
	if err := first.movable(); err != nil {
		return nil, permanent("%v", err)
	}
	w := &walk{j: j, planned: infohash.NewSet(j.memberHashes()...), read: map[infohash.Hash]*source{picked: first}}
	group, _, left, err := j.svc.groupOf(ctx, j.svc.groupsOf(req), j.source.ID, first, j.rec.Way, req.allowedFor(picked), w.member)
	if err != nil {
		return nil, err
	}

	var changes []string
	for _, m := range j.rec.Members {
		src := w.read[m.Hash]
		switch {
		case src == nil:
			changes = append(changes, m.Name+" left the source or no longer shares the files")
		case src.torrent.SavePath != m.SourceSavePath:
			changes = append(changes, m.Name+" moved")
		case m.TargetInstanceID == j.rec.TargetInstanceID && categoryChanged(&req, src, &m):
			changes = append(changes, "the category of "+m.Name+" changed")
		}
	}
	var arrived []*source
	for _, src := range group {
		if !w.planned.Has(src.hash) {
			arrived = append(arrived, src)
			changes = append(changes, "the cross-seed "+src.torrent.Name+" arrived")
		}
	}

	stays := j.svc.deps.Store.leftOf(j.rec)
	before := stays.Len()
	chosen := 0
	for _, hash := range left {
		if holder, claimed := j.svc.deps.Store.claimant(j.source.ID, hash); (!claimed || holder == j.rec.ID) && stays.Add(hash) {
			chosen++
		}
	}
	for _, stay := range w.stays {
		if !stay.held {
			stays.Add(stay.hash)
		}
	}

	if len(changes) == 0 {
		w.logStays(chosen)
		if stays.Len() == before {
			return w.read, nil
		}
		next := *j.rec
		next.Members = slices.Clone(j.rec.Members)
		leaveFilesToSource(next.Members, next.Way, next.Options.After, true)
		if err := j.holdPlan(ctx, &next, stays.Hashes()); err != nil {
			return nil, err
		}
		*j.rec = next
		return w.read, nil
	}

	j.logf("The source changed while the Transfer waited: %s. qui planned the Transfer again.", strings.Join(changes, ", "))
	w.logStays(chosen)
	req.read = w.read
	plan, err := j.replan(ctx, req, Only(hashesOf(group)...))
	refused := err
	if err != nil && len(arrived) > 0 {
		plan, err = j.replan(ctx, req, Only(j.memberHashes()...))
	}
	if err != nil {
		return nil, err
	}
	if refused != nil {
		for _, src := range arrived {
			j.logStay(src.torrent.Name, reasonOf(refused))
		}
	}
	next := *j.rec
	next.Way, next.Members, next.Options, next.Size = plan.record.Way, plan.record.Members, plan.record.Options, plan.record.Size
	next.Options.Choices = keptChoices(req.Choices, plan.group)
	if err := j.holdPlan(ctx, &next, plan.left); err != nil {
		return nil, err
	}
	*j.rec = next
	read := make(map[infohash.Hash]*source, len(plan.group))
	for _, src := range plan.group {
		read[src.hash] = src
	}
	return read, nil
}

func categoryChanged(req *Request, src *source, m *Member) bool {
	category, _ := req.Placement.categoryAndTagsOf(&src.torrent)
	return category != m.Placement.Category
}

func (j *job) replan(ctx context.Context, req Request, allowed Allowed) (*planned, error) {
	req.LeaveCrossSeeds, req.Allowed = true, allowed
	return j.svc.check(ctx, req)
}

func (j *job) holdPlan(ctx context.Context, next *Record, left []infohash.Hash) error {
	return j.svc.deps.Sync.RunAlone(ctx, j.source.ID, func() error { return j.svc.deps.Store.Replan(ctx, next, left...) })
}

func (w *walk) logStays(chosen int) {
	if chosen > 0 {
		w.j.logf("%s", leftLine(chosen, w.j.source))
	}
	for _, stay := range w.stays {
		w.j.logStay(stay.name, stay.reason)
	}
}

func (j *job) logStay(name, reason string) {
	j.logf("The new cross-seed %s stays on %s. %s", name, j.source.Name, reason)
}

func reasonOf(err error) string {
	if r, ok := errors.AsType[*RefusalError](err); ok {
		return r.Reason
	}
	return fmt.Sprintf("qui could not plan the Transfer with it: %v.", err)
}
