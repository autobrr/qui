// Copyright (c) 2026, s0up and the autobrr contributors.
// SPDX-License-Identifier: GPL-2.0-or-later

package crossseed

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"net"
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

type clientAnswer struct {
	err  error
	took time.Duration
	at   time.Time
}

var errNoAnswerYet = fmt.Errorf("the check still waits: %w", context.DeadlineExceeded)

type clientOutage struct {
	err     error
	retryAt time.Time
	probe   chan clientAnswer
}

type clientChecks struct {
	check func(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) error
	gap   time.Duration
	down  map[clientKey]*clientOutage

	slow     map[clientKey]time.Time
	answered chan struct{}
	passedAt time.Time
	reread   bool
	atLimit  bool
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
		slow:     map[clientKey]time.Time{},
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

func (c *clientChecks) start(ctx context.Context, client neededClient, freshness qbittorrent.TorrentFreshness) chan clientAnswer {
	answer, started := make(chan clientAnswer, 1), time.Now()
	go func() {
		err := <-answerWithin(ctx, clientCheckTimeout, func(ctx context.Context) error { return c.check(ctx, client, freshness) })
		answer <- clientAnswer{err: err, took: time.Since(started), at: time.Now()}
		select {
		case c.answered <- struct{}{}:
		default:
		}
	}()
	return answer
}

func (c *clientChecks) record(key clientKey, answer clientAnswer) {
	if answer.err == nil {
		delete(c.down, key)
		if last, slow := c.slow[key]; answer.took >= clientCheckWait/2 || slow && last.IsZero() {
			c.slow[key] = answer.at
		}
		return
	}
	delete(c.slow, key)
	if last, down := c.down[key]; down && errors.Is(answer.err, qbittorrent.ErrInstanceInBackoff) {
		answer.err = last.err
	}
	c.down[key] = &clientOutage{err: answer.err, retryAt: time.Now().Add(c.gap)}
}

func (c *clientChecks) begin(ctx context.Context, clients []neededClient, fresh, alone bool) map[clientKey]chan clientAnswer {
	answers, seen := map[clientKey]chan clientAnswer{}, map[clientKey]bool{}
	for _, client := range clients {
		key := client.key()
		if seen[key] {
			continue
		}
		seen[key] = true
		answeredAt, slow := c.slow[key]
		outage, down := c.down[key]
		switch {
		case down:
			c.probe(ctx, client, outage)
		case slow && !alone && !c.atLimit:
			if fresh {
				c.slow[key] = time.Time{}
			}
		case slow && !fresh && time.Since(answeredAt) < clientAnswerAge:
		case fresh || slow && answeredAt.IsZero():
			answers[key] = c.start(ctx, client, qbittorrent.TorrentsFresh())
		default:
			answers[key] = c.start(ctx, client, qbittorrent.TorrentsByAge(min(c.gap, clientAnswerAge)))
		}
	}
	return answers
}

func (c *clientChecks) collect(ctx, patience context.Context, answers map[clientKey]chan clientAnswer) {
	for key, answer := range answers {
		waiting := patience
		_, slow := c.slow[key]
		if slow && !c.atLimit {
			waiting = ctx
		}
		select {
		case got := <-answer:
			c.record(key, got)
			continue
		case <-waiting.Done():
		}
		select {
		case got := <-answer:
			c.record(key, got)
		default:
			if !slow {
				c.down[key] = &clientOutage{err: errNoAnswerYet, probe: answer}
			}
		}
	}
}

func (c *clientChecks) ask(ctx, patience context.Context, needs []sourceNeeds, fresh, alone bool) {
	var needed, routes []neededClient
	for i := range needs {
		needed = append(needed, needs[i].clients...)
	}
	answers := c.begin(ctx, needed, fresh, alone)
	for i := range needs {
		if _, err := c.outageOf(needs[i].clients); err == nil && needs[i].route != nil {
			routes = append(routes, needs[i].routeRules())
		}
	}
	routeAnswers := c.begin(ctx, routes, fresh, alone)
	c.collect(ctx, patience, answers)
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
	c.collect(ctx, patience, routeAnswers)
}

func (c *clientChecks) probe(ctx context.Context, client neededClient, outage *clientOutage) {
	if outage.probe == nil && time.Until(outage.retryAt) <= 0 {
		outage.probe = c.start(ctx, client, qbittorrent.TorrentsFresh())
	}
	select {
	case answer := <-outage.probe:
		c.record(client.key(), answer)
	default:
	}
}

func (c *clientChecks) forget(instanceID int) {
	maps.DeleteFunc(c.slow, func(key clientKey, _ time.Time) bool { return key.instanceID == instanceID })
}

func (c *clientChecks) outageOf(clients []neededClient) (neededClient, error) {
	for _, client := range clients {
		if outage, down := c.down[client.key()]; down {
			return client, outage.err
		}
	}
	return neededClient{}, nil
}

func (c *clientChecks) recovered(client clientKey) bool {
	if client == (clientKey{}) {
		return false
	}
	if outage, down := c.down[client]; down {
		select {
		case answer := <-outage.probe:
			c.record(client, answer)
		default:
		}
	}
	_, down := c.down[client]
	return !down
}

func (c *clientChecks) takeAnswers() {
	for client := range c.down {
		c.recovered(client)
	}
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
			case answer := <-outage.probe:
				c.record(key, answer)
				recovered = recovered || answer.err == nil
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
	left     time.Duration
	receiver *models.Instance
	outage   *sourceBlocker
}

func (r *linkedReads) note(ctx context.Context, instance *models.Instance, err error) {
	if r == nil || r.outage != nil || ctx.Err() != nil || errors.Is(err, qbittorrent.ErrInstanceDisabled) {
		return
	}
	r.outage = blockedBy(instance, err)
}

func (r *linkedReads) noteAdd(ctx context.Context, err error) {
	if r == nil || r.receiver == nil {
		return
	}
	if _, lost := errors.AsType[net.Error](err); lost || errors.Is(err, io.ErrUnexpectedEOF) {
		r.note(ctx, r.receiver, err)
	}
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
	r.receiver = receiver
	clients = append(clients, receiver)
	answers := make([]chan error, len(clients))
	for i, client := range clients {
		answers[i] = answerWithin(ctx, r.left, func(ctx context.Context) error {
			return routes.CheckReachable(ctx, client, false, qbittorrent.TorrentsFresh())
		})
	}
	for i, answer := range answers {
		if err := <-answer; err != nil {
			if r.left > 0 {
				r.note(ctx, clients[i], err)
			}
			return fmt.Errorf("%w: %s: %s", crossseedroute.ErrUnavailable, clients[i].Name, blockedBy(clients[i], err).cause)
		}
	}
	return nil
}
