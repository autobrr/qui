// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	qbt "github.com/autobrr/go-qbittorrent"
	"github.com/rs/zerolog/log"

	"github.com/autobrr/qui/internal/fsops"
	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/services/crossseed/runresult"
	"github.com/autobrr/qui/internal/services/crossseedroute"
)

const crossSeedUnavailablePrefix = "Cross-seed instance unavailable: "

const (
	visibleRetries    = 3
	visibleRetryDelay = 5 * time.Second
)

type failedRouteDirsKey struct{}

type failedRouteDir struct {
	sourceID int
	baseDir  string
}

func withRouteRun(ctx context.Context) context.Context {
	if _, ok := ctx.Value(failedRouteDirsKey{}).(*sync.Map); ok {
		return ctx
	}
	return context.WithValue(ctx, failedRouteDirsKey{}, &sync.Map{})
}

type candidateRoute struct {
	rows      []models.CrossSeedRouteRow
	crossSeed *models.Instance
	source    *models.Instance
	backend   fsops.Backend

	linkedReads *linkedReads
}

func (r *candidateRoute) receiverOf(instanceID int) int {
	if r == nil {
		return instanceID
	}
	return r.crossSeed.ID
}

func (c CrossSeedCandidate) receiver() (int, string) {
	if c.route != nil {
		return c.route.crossSeed.ID, c.route.crossSeed.Name
	}
	return c.InstanceID, c.InstanceName
}

func (c CrossSeedCandidate) newResult(status runresult.Reason, message string) InstanceCrossSeedResult {
	result := InstanceCrossSeedResult{InstanceID: c.InstanceID, InstanceName: c.InstanceName, Status: status, Message: message}
	if c.route != nil {
		result.CrossSeedInstanceID, result.CrossSeedInstanceName = c.receiver()
	}
	return result
}

func (c CrossSeedCandidate) refuse(result *InstanceCrossSeedResult, refused AddResult) {
	result.Status, result.Message = refused.Status, refused.Message
	if c.route != nil && refused.Message == existsInThisInstance {
		_, receiverName := c.receiver()
		result.Message = "Torrent already exists in Cross-seed instance " + receiverName
	}
	if refused.Existing != nil {
		result.MatchedTorrent = &MatchedTorrent{
			Hash:     refused.Existing.Hash,
			Name:     refused.Existing.Name,
			Progress: refused.Existing.Progress,
			Size:     refused.Existing.Size,
		}
	}
}

func (s *placement) routeOf(ctx context.Context, instanceID int, reads *linkedReads) (*candidateRoute, error) {
	route, saved, err := s.savedRouteOf(ctx, instanceID)
	if err != nil || route == nil {
		return nil, err
	}
	route.linkedReads = reads
	err = s.crossSeedRoutes.Check(ctx, saved)
	if errors.Is(err, crossseedroute.ErrUnavailable) {
		reads.note(ctx, route.crossSeed, errors.Unwrap(err))
	}
	return route, err
}

func (s *placement) savedRouteOf(ctx context.Context, instanceID int) (*candidateRoute, *models.CrossSeedRoute, error) {
	if s.crossSeedRoutes == nil {
		return nil, nil, nil
	}
	saved, err := s.crossSeedRoutes.Get(ctx, instanceID)
	if err != nil || saved == nil {
		return nil, nil, err
	}
	crossSeed, err := s.instanceStore.Get(ctx, saved.CrossSeedInstanceID)
	if err != nil {
		return nil, nil, err
	}
	return &candidateRoute{rows: saved.Rows, crossSeed: crossSeed}, saved, nil
}

func (s *placement) sortSourceInstancesFirst(ctx context.Context, candidates []CrossSeedCandidate) {
	if s.crossSeedRoutes == nil || len(candidates) < 2 {
		return
	}
	routes, err := s.crossSeedRoutes.List(ctx)
	if err != nil {
		log.Debug().Err(err).Msg("[CROSSSEED] Failed to read cross-seed routes; candidates keep their order")
		return
	}
	routed := make(map[int]bool, len(routes))
	for _, route := range routes {
		routed[route.SourceInstanceID] = true
	}
	rank := func(c CrossSeedCandidate) int {
		if routed[c.InstanceID] {
			return 0
		}
		return 1
	}
	slices.SortStableFunc(candidates, func(a, b CrossSeedCandidate) int { return cmp.Compare(rank(a), rank(b)) })
}

func routeFailure(err error) (runresult.Reason, string) {
	ruleErr, ok := errors.AsType[*crossseedroute.RuleError](err)
	if !ok {
		return runresult.Error, "Failed to read the cross-seed route: " + err.Error()
	}
	if errors.Is(err, crossseedroute.ErrUnavailable) {
		return runresult.CrossSeedUnavailable, ruleErr.Message
	}
	return runresult.CrossSeedUnavailable, crossSeedUnavailablePrefix + ruleErr.Message
}

func (s *placement) loadSource(ctx context.Context, route *candidateRoute, sourceID int) (runresult.Reason, string, bool) {
	backend, source, err := s.backendPool.Require(ctx, sourceID, models.CapabilityWrite)
	if err != nil {
		return runresult.Error, fmt.Sprintf("Failed to read the Source instance: %v", err), true
	}
	switch {
	case models.FilesystemAccessMode(source) != models.FilesystemModeLocal:
		return runresult.CrossSeedUnavailable, crossSeedUnavailablePrefix + source.Name + " needs Local Filesystem Access to route its cross-seeds", true
	case !source.UseHardlinks && !source.UseReflinks:
		return runresult.CrossSeedUnavailable, crossSeedUnavailablePrefix + source.Name + " must use hardlink or reflink mode to route its cross-seeds", true
	}
	route.source, route.backend = source, backend
	return runresult.Reason{}, "", false
}

func (s *placement) checkVisible(ctx context.Context, route *candidateRoute, d fsops.PathDialect, baseDir, target string) (runresult.Reason, string, bool) {
	dir, _ := crossseedroute.ToCrossSeed(d, route.rows, baseDir, d.Dir(target))
	name := d.Base(target)
	key := failedRouteDir{route.source.ID, fsops.CleanPath(d, baseDir)}
	failed, ok := ctx.Value(failedRouteDirsKey{}).(*sync.Map)
	if !ok {
		failed = &sync.Map{}
	}
	retries := visibleRetries
	if _, ok := failed.Load(key); ok {
		retries = 0
	}
	stopped := func() (runresult.Reason, string, bool) {
		return runresult.Error, "Visibility check stopped: " + context.Cause(ctx).Error(), true
	}
	for attempt := 0; ; attempt++ {
		content, err := s.syncManager.AwaitDirectoryContent(ctx, route.crossSeed.ID, dir, qbt.DirectoryContentFiles)
		found, err := crossseedroute.ListingHas(content, err, dir, name)
		switch {
		case found:
			return runresult.Reason{}, "", false
		case ctx.Err() != nil:
			return stopped()
		case err != nil && !errors.Is(err, crossseedroute.ErrCannotSeeFolder):
			route.linkedReads.note(ctx, route.crossSeed, err)
			cause := strings.TrimPrefix(err.Error(), crossseedroute.ErrUnavailable.Error()+": ")
			return runresult.CrossSeedUnavailable, crossSeedUnavailablePrefix + route.crossSeed.Name + ": " + cause, true
		case attempt < retries:
			select {
			case <-ctx.Done():
				return stopped()
			case <-time.After(cmp.Or(s.visibleRetryDelay, visibleRetryDelay)):
			}
			continue
		}
		failed.Store(key, struct{}{})
		return runresult.CrossSeedCannotSee, "Cross-seed instance cannot see the data at " + dir, true
	}
}
