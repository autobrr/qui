// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/autobrr/qui/internal/models"
	"github.com/autobrr/qui/internal/qbittorrent"
	"github.com/autobrr/qui/internal/services/crossseedroute"
)

const (
	clientCheckTimeout = 30 * time.Second
	clientCheckWait    = 2 * time.Second
	clientCheckGap     = 2 * time.Minute
	clientAnswerAge    = 10 * time.Second
	sourcePassGap      = time.Second
)

type neededClient struct {
	instance *models.Instance
	lists    bool
	route    *models.CrossSeedRoute
}

type clientKey struct {
	instanceID int
	lists      bool
	routeOf    int
}

func (c neededClient) key() clientKey {
	key := clientKey{instanceID: c.instance.ID, lists: c.lists}
	if c.route != nil {
		key.routeOf = c.route.SourceInstanceID
	}
	return key
}

type clientOutage struct {
	err     error
	retryAt time.Time
	probe   chan error
}

type clientChecks struct {
	check func(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error
	gap   time.Duration
	down  map[clientKey]*clientOutage

	late     map[clientKey]bool
	answered chan struct{}
	passedAt time.Time
	reread   bool
}

func (c *clientChecks) passDue() bool {
	if time.Since(c.passedAt) < min(c.gap, sourcePassGap) {
		return false
	}
	c.passedAt = time.Now()
	return true
}

func (s *Service) newClientChecks() *clientChecks {
	return &clientChecks{
		check: func(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error {
			if client.route != nil {
				return s.placement.crossSeedRoutes.Check(ctx, client.route)
			}
			return s.placement.crossSeedRoutes.CheckReachable(ctx, client.instance, client.lists, freshness)
		},
		gap:      cmp.Or(s.clientCheckGap, clientCheckGap),
		down:     map[clientKey]*clientOutage{},
		late:     map[clientKey]bool{},
		answered: make(chan struct{}, 1),
	}
}

func answerWithin(ctx context.Context, limit time.Duration, call func(ctx context.Context) error) chan error {
	answer := make(chan error, 1)
	go func() {
		callCtx, cancel := context.WithTimeout(ctx, limit)
		defer cancel()
		returned := make(chan error, 1)
		go func() { returned <- call(callCtx) }()
		select {
		case err := <-returned:
			answer <- err
		case <-callCtx.Done():
			answer <- callCtx.Err()
		}
	}()
	return answer
}

func (c *clientChecks) start(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) chan error {
	answer := make(chan error, 1)
	go func() {
		answer <- <-answerWithin(ctx, clientCheckTimeout, func(ctx context.Context) error { return c.check(ctx, client, freshness) })
		select {
		case c.answered <- struct{}{}:
		default:
		}
	}()
	return answer
}

func (c *clientChecks) record(key clientKey, err error) {
	if err == nil {
		delete(c.down, key)
		return
	}
	if last, down := c.down[key]; down && errors.Is(err, qbittorrent.ErrInstanceInBackoff) {
		err = last.err
	}
	c.down[key] = &clientOutage{err: err, retryAt: time.Now().Add(c.gap)}
}

func (c *clientChecks) begin(ctx context.Context, clients []neededClient, freshness qbittorrent.TorrentFreshness) map[clientKey]chan error {
	answers := map[clientKey]chan error{}
	for _, client := range clients {
		key := client.key()
		if outage, down := c.down[key]; down {
			c.probe(ctx, client, outage)
		} else if _, asked := answers[key]; !asked && !c.late[key] {
			answers[key] = c.start(ctx, client, freshness)
		}
	}
	return answers
}

func (c *clientChecks) collect(patience context.Context, answers map[clientKey]chan error) {
	for key, answer := range answers {
		select {
		case err := <-answer:
			c.record(key, err)
			continue
		case <-patience.Done():
		}
		select {
		case err := <-answer:
			c.record(key, err)
		default:
			c.down[key] = &clientOutage{err: context.DeadlineExceeded, probe: answer}
		}
	}
}

func (c *clientChecks) ask(ctx, patience context.Context, needs []sourceNeeds, freshness qbittorrent.TorrentFreshness) {
	var needed, routes []neededClient
	for i := range needs {
		needed = append(needed, needs[i].clients...)
	}
	answers := c.begin(ctx, needed, freshness)
	for i := range needs {
		if _, err := c.outageOf(needs[i].clients); err == nil && needs[i].route != nil {
			routes = append(routes, needs[i].routeRules())
		}
	}
	routeAnswers := c.begin(ctx, routes, freshness)
	c.collect(patience, answers)
	for i := range needs {
		if needs[i].route == nil {
			continue
		}
		rules := needs[i].routeRules()
		if _, err := c.outageOf(needs[i].clients); err != nil {
			delete(routeAnswers, rules.key())
		}
		needs[i].clients = append(needs[i].clients, rules)
	}
	c.collect(patience, routeAnswers)
}

func (c *clientChecks) probe(ctx context.Context, client neededClient, outage *clientOutage) {
	if outage.probe == nil && time.Until(outage.retryAt) <= 0 {
		outage.probe = c.start(ctx, client, qbittorrent.TorrentsFresh())
	}
	select {
	case err := <-outage.probe:
		c.record(client.key(), err)
	default:
	}
}

func (c *clientChecks) outageOf(clients []neededClient) (neededClient, error) {
	for _, client := range clients {
		if outage, down := c.down[client.key()]; down {
			return client, outage.err
		}
	}
	return neededClient{}, nil
}

func (c *clientChecks) awaitRecovery(ctx context.Context) bool {
	if c == nil {
		return false
	}
	for {
		recovered, pending := false, false
		for key, outage := range c.down {
			if outage.probe == nil {
				continue
			}
			select {
			case err := <-outage.probe:
				c.record(key, err)
				if err == nil {
					recovered, c.late[key] = true, true
				}
			default:
				pending = true
			}
		}
		if recovered {
			c.passedAt = time.Time{}
		}
		if recovered || !pending {
			return recovered
		}
		select {
		case <-c.answered:
		case <-ctx.Done():
			return false
		}
	}
}

type linkedReads struct {
	left time.Duration
}

func (state *searchRunState) applyDefaults() triggerDefaults {
	defaults := state.opts.triggerDefaults
	if state.opts.combined() {
		defaults.linkedReads = &linkedReads{left: clientCheckTimeout}
	}
	return defaults
}

func (r *linkedReads) refresh(ctx context.Context, routes *crossseedroute.Service, receiverID int) error {
	if r == nil || routes == nil {
		return nil
	}
	started := time.Now()
	defer func() { r.left -= time.Since(started) }()
	clients, err := routes.EnabledSources(ctx, receiverID)
	if err != nil {
		return err
	}
	receiver, err := routes.Instance(ctx, receiverID)
	if err != nil {
		return err
	}
	clients = append(clients, receiver)
	answers := make([]chan error, len(clients))
	for i, client := range clients {
		answers[i] = answerWithin(ctx, r.left, func(ctx context.Context) error {
			return routes.CheckReachable(ctx, client, false, qbittorrent.TorrentsFresh())
		})
	}
	for i, answer := range answers {
		if err := <-answer; err != nil {
			return fmt.Errorf("%w: %s: %s", crossseedroute.ErrUnavailable, clients[i].Name, blockedBy(clients[i], err).cause)
		}
	}
	return nil
}
