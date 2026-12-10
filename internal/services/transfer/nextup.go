// Copyright (c) 2025-2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package transfer

import (
	"context"
	"encoding/json/v2"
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
	if err != nil && !planned && ctx.Err() == nil {
		w.stays = append(w.stays, newStay{hash: hash, name: name, reason: fmt.Sprintf("qui could not read it: %v.", err)})
		return nil, nil
	}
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

func (j *job) readWhenNextUp(ctx context.Context, resumed bool) (map[infohash.Hash]*source, error) {
	if resumed {
		return nil, nil
	}
	if err := j.checkInstances(ctx); err != nil {
		return nil, err
	}
	return j.nextUp(ctx)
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
	group, stay, left, atPath, err := j.svc.groupOf(ctx, j.svc.groupsOf(req), j.source.ID, first, j.rec.Way, req.allowedFor(picked), w.member)
	if errors.Is(err, errFindGroup) && ctx.Err() == nil {
		j.logf("qui could not check the cross-seeds on %s, so the Transfer runs as planned: %v.", j.source.Name, err)
		return w.read, nil
	}
	if err != nil {
		return nil, err
	}
	changes, arrived := w.changes(&req, group)
	stays, added, chosen, chosenAtPath := w.staysOf(left, infohash.NewSet(atPath...))
	if len(changes) == 0 {
		w.logStays(chosen, chosenAtPath)
		if n := len(slices.DeleteFunc(slices.Clone(stay), func(hash infohash.Hash) bool { return slices.Contains(j.rec.Options.LeavesLinked, hash.String()) })); n > 0 {
			j.logf("%s", stayLine(n, j.source, j.target))
		}
		linked := slices.DeleteFunc(left, func(hash infohash.Hash) bool { return !stays.Has(hash) || slices.Contains(atPath, hash) })
		return w.keep(ctx, stays, added, slices.Concat(stay, linked), atPath)
	}
	j.logf("The source changed while the Transfer waited: %s. qui planned the Transfer again.", strings.Join(changes, ", "))
	w.logStays(chosen, chosenAtPath)
	req.read = w.read
	return j.planAgain(ctx, req, group, arrived)
}

func (w *walk) keep(ctx context.Context, stays *infohash.Set, added bool, linked, atPath []infohash.Hash) (map[infohash.Hash]*source, error) {
	j := w.j
	next := *j.rec
	next.Options.LeavesLinked = slices.DeleteFunc(slices.Clone(next.Options.LeavesLinked), func(hash string) bool {
		return slices.ContainsFunc(atPath, func(h infohash.Hash) bool { return h.String() == hash })
	})
	added = added || len(next.Options.LeavesLinked) < len(j.rec.Options.LeavesLinked)
	for _, hash := range linked {
		if !slices.Contains(next.Options.LeavesLinked, hash.String()) {
			next.Options.LeavesLinked, added = append(next.Options.LeavesLinked, hash.String()), true
		}
	}
	if !added {
		return w.read, nil
	}
	next.Members = slices.Clone(j.rec.Members)
	leaveFilesToSource(next.Members, next.Way, next.Options.After, true)
	if err := j.holdPlan(ctx, &next, stays.Hashes()); err != nil {
		return nil, err
	}
	*j.rec = next
	return w.read, nil
}

func (w *walk) changes(req *Request, group []*source) (changes []string, arrived []*source) {
	j := w.j
	for _, m := range j.rec.Members {
		src := w.read[m.Hash]
		switch {
		case src == nil:
			changes = append(changes, m.Name+" left the source or no longer shares the files")
		case src.torrent.SavePath != m.SourceSavePath:
			changes = append(changes, m.Name+" moved")
		case m.TargetInstanceID == j.rec.TargetInstanceID && categoryChanged(req, src, &m):
			changes = append(changes, "the category of "+m.Name+" changed")
		}
	}
	for _, src := range group {
		if !w.planned.Has(src.hash) {
			arrived = append(arrived, src)
			changes = append(changes, "the cross-seed "+src.torrent.Name+" arrived")
		}
	}
	return changes, arrived
}

func (w *walk) staysOf(left []infohash.Hash, atPath *infohash.Set) (stays *infohash.Set, added bool, chosen, chosenAtPath int) {
	j := w.j
	stays = j.svc.deps.Store.leftOf(j.rec)
	before := stays.Len()
	for _, hash := range left {
		if _, held := j.svc.deps.Store.claimant(j.source.ID, hash); !held && stays.Add(hash) {
			chosen++
			if atPath.Has(hash) {
				chosenAtPath++
			}
		}
	}
	for _, stay := range w.stays {
		if !stay.held {
			stays.Add(stay.hash)
		}
	}
	return stays, stays.Len() > before, chosen, chosenAtPath
}

func (j *job) planAgain(ctx context.Context, req Request, group, arrived []*source) (map[infohash.Hash]*source, error) {
	plan, err := j.takePlan(ctx, req, Only(hashesOf(group)...))
	refused := err
	if err != nil && len(arrived) > 0 {
		plan, err = j.takePlan(ctx, req, Only(j.memberHashes()...))
	}
	if err != nil {
		return nil, err
	}
	if refused != nil {
		for _, src := range arrived {
			j.logStay(src.torrent.Name, reasonOf(refused))
		}
	}
	read := make(map[infohash.Hash]*source, len(plan.group))
	for _, src := range plan.group {
		read[src.hash] = src
	}
	return read, nil
}

func (j *job) takePlan(ctx context.Context, req Request, allowed Allowed) (*planned, error) {
	plan, err := j.replan(ctx, req, allowed)
	if err != nil {
		return nil, err
	}
	next := *j.rec
	next.Way, next.Members, next.Options, next.Size = plan.record.Way, plan.record.Members, plan.record.Options, plan.record.Size
	next.Options.Choices = keptChoices(req.Choices, plan.group)
	if err := j.holdPlan(ctx, &next, plan.left); errors.Is(err, ErrClaimed) {
		return nil, &RefusalError{Reason: reasonHeld, err: err}
	} else if err != nil {
		return nil, err
	}
	*j.rec = next
	return plan, nil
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

func (w *walk) logStays(chosen, chosenAtPath int) {
	for _, line := range w.j.svc.stayLog(0, chosen, chosenAtPath, w.j.source, w.j.target) {
		w.j.logf("%s", line.Message)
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

func (s *Store) Replan(ctx context.Context, record *Record, leftOnSource ...infohash.Hash) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("plan transfer %d again: %w", record.ID, err)
	}
	defer func() { _ = tx.Rollback() }()
	options, err := json.Marshal(record.Options)
	if err != nil {
		return err
	}
	logLines, err := json.Marshal(record.Log)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE torrent_transfers SET way = ?, options_json = ?, log_json = ?, size = ? WHERE id = ?`,
		string(record.Way), string(options), string(logLines), record.Size, record.ID); err != nil {
		return fmt.Errorf("plan transfer %d again: %w", record.ID, err)
	}
	for _, statement := range []string{`DELETE FROM torrent_transfer_members WHERE transfer_id = ?`, `DELETE FROM torrent_transfer_claims WHERE transfer_id = ?`} {
		if _, err := tx.ExecContext(ctx, statement, record.ID); err != nil {
			return fmt.Errorf("plan transfer %d again: %w", record.ID, err)
		}
	}
	var claimed []torrentKey
	for i := range record.Members {
		if err := insertMember(ctx, tx, record.ID, i, &record.Members[i]); err != nil {
			return err
		}
		key := torrentKey{record.SourceInstanceID, record.Members[i].Hash}
		if err := claim(ctx, tx, key, record.ID); err != nil {
			return err
		}
		claimed = append(claimed, key)
	}
	for _, hash := range leftOnSource {
		key := torrentKey{record.SourceInstanceID, hash}
		switch err := claim(ctx, tx, key, record.ID); {
		case errors.Is(err, ErrClaimed):
		case err != nil:
			return err
		default:
			claimed = append(claimed, key)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("plan transfer %d again: %w", record.ID, err)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	for key, claimant := range s.claims {
		if claimant == record.ID {
			delete(s.claims, key)
		}
	}
	for _, key := range claimed {
		s.claims[key] = record.ID
	}
	return nil
}

func (s *Store) leftOf(r *Record) *infohash.Set {
	members := infohash.NewSet()
	for _, m := range r.Members {
		members.Add(m.Hash)
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	left := infohash.NewSet()
	for key, claimant := range s.claims {
		if claimant == r.ID && !members.Has(key.hash) {
			left.Add(key.hash)
		}
	}
	return left
}
